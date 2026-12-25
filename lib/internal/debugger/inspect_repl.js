'use strict';
// The prompt of `node inspect`: its commands, and how it shows what the program has.
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const util = require('util');
const { fileURLToPath } = require('url');
const { codes: { ERR_DEBUGGER_ERROR } } = require('internal/errors');
const { validateNumber, validateString } = require('internal/validators');
const { waitForDebugger } = require('internal/debugger/inspect_helpers');
const debuglog = util.debuglog('inspect');

const { custom } = util.inspect;
const kShortcuts = { cont: 'c', next: 'n', step: 's', out: 'o', backtrace: 'bt', setBreakpoint: 'sb', clearBreakpoint: 'cb', run: 'r', exec: 'p' };
const HELP = `
run, restart, r       Run the application or reconnect
kill                  Kill a running application or disconnect

cont, c               Resume execution
next, n               Continue to next line in current file
step, s               Step into, potentially entering a function
out, o                Step out, leaving the current function
backtrace, bt         Print the current backtrace
list                  Print the source around the current line where execution
                      is currently paused
setContextLineNumber  Set which lines to check for context
setBreakpoint, sb     Set a breakpoint
clearBreakpoint, cb   Clear a breakpoint
breakpoints           List all known breakpoints
breakOnException      Pause execution whenever an exception is thrown
breakOnUncaught       Pause execution whenever an exception isn't caught
breakOnNone           Don't pause on exceptions (this is the default)

watch(expr)           Start watching the given expression
unwatch(expr)         Stop watching an expression
unwatch(index)        Stop watching an expression at specific index from watch list
watchers              Print all watched expressions and their current values

exec(expr), p(expr), exec expr, p expr
                      Evaluate the expression and print the value
repl                  Enter a debug repl that works like exec

scripts               List application scripts that are currently loaded
scripts(true)         List all scripts (including node-internals)

profile               Start CPU profiling session.
profileEnd            Stop current CPU profiling session.
profiles              Array of completed CPU profiling sessions.
profiles[n].save(filepath = 'node.cpuprofile')
                      Save CPU profiling session to disk as JSON.

takeHeapSnapshot(filepath = 'node.heapsnapshot')
                      Take a heap snapshot and save to disk as JSON.
`.trim();

const isNativeUrl = (url) => url.startsWith('node:internal/') || require('module').isBuiltin(url.replace(/\.js$/, ''));
/** A path within the current directory is shown without that. */
function relativePath(url) {
  const file = url.startsWith('file://') ? fileURLToPath(url) : url, dir = path.join(path.resolve(), 'x').slice(0, -1);
  return file.startsWith(dir) ? file.slice(dir.length) : file;
}
/** A number with a prefix, as wide as `max` is. */
const leftPad = (n, prefix, max) => prefix + `${n}`.padStart(Math.max(2, `${max}`.length));
const capitalized = (s) => s[0].toUpperCase() + s.slice(1);

// ---- values of the program

function errorOf({ className, description }) {
  const err = new ERR_DEBUGGER_ERROR(description ? /^\w+: ([^\n]+)/.exec(description)?.[1] ?? description : '<unknown>');
  err.stack = description;
  Object.defineProperty(err, 'name', { __proto__: null, value: className });
  return err;
}
/** A value within a preview, of which there is only a text. */
function showProperty({ type, subtype, value }) {
  const opts = { stylize: (s) => s };
  if (type === 'string' || type === 'undefined') return util.inspect(value, opts);
  return (type === 'object' || type === 'symbol') && subtype === 'date' ? util.inspect(new Date(value)) : value;
}
function showPreview(preview, opts) {
  const { type, subtype, description, entries, overflow, properties } = preview;
  if (type !== 'object') return description;
  switch (subtype) {
    case 'date': return util.inspect(new Date(description), opts);
    case 'null': return util.inspect(null, opts);
    case 'regexp': return opts.stylize(description, 'regexp');
    case 'set': case 'map': {
      if (!entries) return `${description} ${overflow ? '{ ... }' : '{}'}`;
      return `${description} { ${entries.map(({ key, value }) => `${subtype === 'map' ? `${showPreview(key, opts)} => ` : ''}${showPreview(value, opts)}`).join(', ')} }`;
    }
    case 'array': case undefined: {
      const isArray = subtype === 'array';
      if (properties.length === 0) return isArray ? '[]' : '{}';
      const parts = properties.map((p, i) => (p.name === `${i}` ? showProperty(p) : `${p.name}: ${showProperty(p)}`));
      if (overflow) parts.push('...');
      const line = parts.join(', '), text = line.length > 60 ? parts.join(',\n  ') : line;
      return isArray ? `[ ${text} ]` : `{ ${text} }`;
    }
    default: return description;
  }
}
class RemoteObject {
  constructor(attributes) {
    Object.assign(this, attributes);
    if (this.type === 'number') this.value = Number(this.unserializableValue ?? this.value);
  }
  [custom](depth, opts) {
    const { type, subtype, value, description, className, preview } = this;
    switch (type) {
      case 'boolean': case 'number': case 'string': case 'undefined': return util.inspect(value, opts);
      case 'symbol': return opts.stylize(description, 'special');
      case 'function': { const name = /^(?:function\*? )?([^(\s]+)\(/.exec(description)?.[1]; return opts.stylize(`[${className}${name === undefined ? '' : `: ${name}`}]`, 'special'); }
      case 'object':
        if (subtype === 'date') return util.inspect(new Date(description), opts);
        if (subtype === 'null') return util.inspect(null, opts);
        if (subtype === 'regexp') return opts.stylize(description, 'regexp');
        if (subtype === 'map' || subtype === 'set') return `${description} ${showPreview(preview, opts)}`;
        return preview ? showPreview(preview, opts) : description;
      default: return description;
    }
  }
}
const resultOf = ({ result, wasThrown }) => (wasThrown ? errorOf(result) : new RemoteObject(result));

class ScopeSnapshot {
  constructor(scope, properties) {
    Object.assign(this, scope);
    this.properties = new Map(properties.map((p) => [p.name, new RemoteObject(p.value)]));
    this.completionGroup = [...this.properties.keys()];
  }
  [custom](depth, opts) { return util.inspect(this.properties, opts).replace(/^Map(?:\(\d+\))? /, () => `${capitalized(this.type)}${this.name ? `<${this.name}>` : ''} `); }
}

// ---- the prompt

function createRepl(inspector) {
  const { Debugger, HeapProfiler, Profiler, Runtime, client } = inspector;
  const inspectOptions = { colors: inspector.stdout.isTTY };
  const inspect = (value) => util.inspect(value, inspectOptions);
  const print = (value, newline = true) => inspector.print(typeof value === 'string' ? value : inspect(value), newline);

  // what outlives a restart of the program
  let repl, exceptionState = 'none', lastCommand, snapshotting = null, contextLines = 2;
  const history = { control: [], debug: [] }, watched = [], breakpoints = [], profiles = [];
  // what does not
  let scripts, frames, frame, leaveDebugRepl, initialRender, wantsInitialRender = false;
  function reset() {
    scripts = {};
    frames = frame = null;
    leaveDebugRepl?.();
    leaveDebugRepl = null;
  }
  reset();
  client.on('close', reset);

  function currentFrame() { if (!frame) throw new ERR_DEBUGGER_ERROR('Requires execution to be paused'); return frame; }

  // ---- scripts and source text

  const isCurrent = ({ scriptId }) => frame !== null && frame.location.scriptId === scriptId;
  const formatScripts = (all = false) => Object.values(scripts).filter((s) => all || !s.isNative || isCurrent(s)).map((s) => `${isCurrent(s) ? '*' : ' '} ${s.scriptId}: ${relativePath(s.url)}${s.isNative ? ' <native>' : ''}`).join('\n');
  const listScripts = (all = false) => print(formatScripts(all));
  listScripts[custom] = () => formatScripts();

  class SourceSnippet {
    constructor(location, delta, source) { Object.assign(this, location, { delta, source }); }
    [custom](depth, { colors }) {
      const { scriptId, lineNumber, columnNumber, delta, source } = this;
      const first = Math.max(1, lineNumber - delta + 1), last = lineNumber + delta + 1;
      return source.split('\n').slice(first - 1, last).map((text, i) => {
        const line = first + i, here = line === lineNumber + 1;
        if (here && colors) text = text.slice(0, columnNumber) + text.slice(columnNumber).replace(/(.+?)([^\w]|$)/, '\u001b[32m$1\u001b[39m$2');
        const hasBreakpoint = breakpoints.some(({ location: l }) => l && l.scriptId === scriptId && l.lineNumber + 1 === line);
        return `${leftPad(line, here ? '>' : hasBreakpoint ? '*' : ' ', last)} ${text}`;
      }).join('\n');
    }
  }
  async function snippet(location, delta = 5) {
    const { scriptSource } = await Debugger.getScriptSource({ scriptId: location.scriptId });
    return new SourceSnippet(location, delta, scriptSource);
  }

  class CallFrame {
    constructor(callFrame) { Object.assign(this, callFrame); }
    loadScopes() {
      return Promise.all(this.scopeChain.filter((s) => s.type !== 'global').map(async (scope) => {
        const { result } = await Runtime.getProperties({ objectId: scope.object.objectId, generatePreview: true });
        return new ScopeSnapshot(scope, result);
      }));
    }
    list(delta = 5) { return snippet(this.location, delta); }
  }
  class Backtrace extends Array {
    [custom]() {
      return [...this].map(({ location: { scriptId, lineNumber, columnNumber }, functionName }, i) => {
        const url = scripts[scriptId]?.url;
        return `#${i} ${functionName || '(anonymous)'} ${(url && relativePath(url)) || '<unknown>'}:${lineNumber + 1}:${columnNumber}`;
      }).join('\n');
    }
  }
  const list = (delta = 5) => currentFrame().list(delta).catch((err) => { print("You can't list source code right now"); throw err; });

  // ---- evaluating

  /** Evaluates in the frame where the program stands, or globally. */
  function evaluate(expression, more) {
    const params = { expression, ...more };
    return frame ? Debugger.evaluateOnCallFrame({ callFrameId: frame.callFrameId, ...params }) : Runtime.evaluate(params);
  }
  async function exec(code) {
    if (code === '.scope') return (await currentFrame().loadScopes()).map((s) => s.completionGroup); // for completion
    return resultOf(await evaluate(code, { objectGroup: 'node-inspect', generatePreview: true }));
  }
  /** `exec 1 + 1` is a short way to write a call; an empty line repeats the last command. */
  function commandOf(input) {
    if (input === '\n') return lastCommand;
    const match = /^\s*(?:exec|p)\s+([^\n]*)/.exec(input);
    if (match) input = match[1];
    if (/^\s*\{/.test(input) && !/;\s*$/.test(input)) input = `(${input.trim()})\n`;
    return lastCommand = match ? `exec(${JSON.stringify(input)})` : input;
  }
  function controlEval(input, context, filename, callback) {
    debuglog('eval:', input);
    try {
      const result = vm.runInContext(commandOf(input), context, filename);
      if (typeof result?.then === 'function') result.then((value) => callback(null, value), callback); else callback(null, result);
    } catch (err) { callback(err); }
  }
  function debugEval(input, context, filename, callback) { exec(input).then((value) => callback(null, value), callback); }

  async function formatWatchers(verbose = false) {
    if (watched.length === 0) return '';
    const values = await Promise.all(watched.map((e) => exec(e).catch((err) => `<${err.message}>`)));
    const text = watched.map((e, i) => {
      const value = inspect(values[i]);
      return `${leftPad(i, ' ', watched.length - 1)}: ${e} =${value.includes('\n') ? `\n    ${value.replaceAll('\n', '\n    ')}` : ` ${value}`}`;
    }).join('\n');
    return verbose ? `Watchers:\n${text}\n` : text;
  }

  // ---- breakpoints

  function resolved({ breakpointId, location }) {
    const url = scripts[location.scriptId]?.url;
    if (url) location.scriptUrl = url;
    const known = breakpoints.find((b) => b.breakpointId === breakpointId);
    if (known !== undefined) known.location = location; else breakpoints.push({ breakpointId, location });
  }
  function listBreakpoints() {
    if (breakpoints.length === 0) { print('No breakpoints yet'); return; }
    const place = (l) => (l ? `${relativePath(scripts[l.scriptId]?.url ?? l.scriptUrl)}:${l.lineNumber + 1}` : '<unknown location>');
    print(breakpoints.map((b, i) => `#${i} ${place(b.location)}`).join('\n'));
  }
  /** (): here; (line): in this script; ('name', line): in the script whose URL has that; ('fn()'): at calls of a function. */
  async function setBreakpoint(script, line, condition, silent) {
    const registered = ({ breakpointId, actualLocation }) => {
      resolved({ breakpointId, location: actualLocation });
      if (actualLocation?.scriptId) return silent ? undefined : snippet(actualLocation, 5);
      print(`Warning: script '${script}' was not loaded yet.`);
      return undefined;
    };
    const at = async (location) => registered(await Debugger.setBreakpoint({ location, condition }));
    if (script === undefined) return at(currentFrame().location);
    if (line === undefined && typeof script === 'number') return at({ scriptId: currentFrame().location.scriptId, lineNumber: script - 1 });
    validateString(script, 'script');
    if (script.endsWith('()')) {
      const { result, wasThrown } = await evaluate(`debug(${script.slice(0, -2)})`, { includeCommandLineAPI: true });
      return wasThrown ? errorOf(result) : undefined;
    }
    const found = scripts[script] ? [script] : Object.keys(scripts).filter((id) => scripts[id].url.includes(script));
    if (found.length > 1) { print('Script name is ambiguous'); return undefined; }
    if (line <= 0) { print('Line should be a positive value'); return undefined; }
    if (found.length === 1) return at({ scriptId: found[0], lineNumber: line - 1 });
    const { breakpointId } = await Debugger.setBreakpointByUrl({ urlRegex: `^(.*[\\/\\\\])?${script.replace(/([/\\.?*()^${}|[\]])/g, '\\$1')}$`, lineNumber: line - 1, condition });
    return registered({ breakpointId, actualLocation: { scriptUrl: `.*/${script}$`, lineNumber: line - 1 } });
  }
  async function clearBreakpoint(url, line) {
    const found = breakpoints.find(({ location: l }) => l && scripts[l.scriptId]?.url.includes(url) && l.lineNumber + 1 === line);
    if (found === undefined) { print(`Could not find breakpoint at ${url}:${line}`); return; }
    await Debugger.removeBreakpoint({ breakpointId: found.breakpointId });
    breakpoints.splice(breakpoints.indexOf(found), 1);
  }
  async function restoreBreakpoints() {
    const again = breakpoints.splice(0).filter(({ location }) => location.scriptUrl);
    await Promise.all(again.map(({ location: { scriptUrl, lineNumber } }) => setBreakpoint(scriptUrl, lineNumber + 1)));
    if (again.length > 0) print(`${again.length} breakpoints restored.`);
  }
  async function setPauseOnExceptions(state) { await Debugger.setPauseOnExceptions({ state }); exceptionState = state; }

  // ---- what the program does

  Debugger.on('paused', ({ callFrames, reason }) => {
    if (process.env.NODE_INSPECT_RESUME_ON_START === '1' && reason === 'Break on start') { client.callMethod('Debugger.resume'); return; }
    frames = Backtrace.from(callFrames, (f) => new CallFrame(f));
    frame = frames[0];
    const { scriptId, lineNumber } = frame.location, script = scripts[scriptId];
    const header = `${reason === 'other' ? 'break' : reason} in ${script ? relativePath(script.url) : '[unknown]'}:${lineNumber + 1}`;
    const render = inspector.suspendReplWhile(async () => {
      const [watchers, context] = await Promise.all([formatWatchers(true), frame.list(contextLines)]);
      print(`${header}\n${watchers ? `${watchers}\n` : ''}${inspect(context)}`);
    });
    if (wantsInitialRender) initialRender ??= render;
  });
  const resumed = () => { frames = frame = null; };
  Debugger.on('resumed', resumed);
  Debugger.on('breakpointResolved', resolved);
  Debugger.on('scriptParsed', (script) => { if (script.url) scripts[script.scriptId] = { isNative: isNativeUrl(script.url), ...script }; });

  // ---- profiles and snapshots

  class Profile {
    constructor(data) { this.data = data; profiles.push(this); }
    [custom](depth, { stylize }) { return stylize(`[Profile ${this.data.endTime - this.data.startTime}\u03bcs]`, 'special'); }
    save(filename = 'node.cpuprofile') {
      const file = path.resolve(filename);
      fs.writeFileSync(file, JSON.stringify(this.data));
      print(`Saved profile to ${file}`);
    }
  }
  Profiler.on('consoleProfileFinished', ({ profile }) => { new Profile(profile); print(`Captured new CPU profile.\nAccess it with profiles[${profiles.length - 1}]`); });

  function takeHeapSnapshot(filename = 'node.heapsnapshot') {
    if (snapshotting) { print('Cannot take heap snapshot because another snapshot is in progress.'); return snapshotting; }
    return snapshotting = (async () => {
      const file = path.resolve(filename), writer = fs.createWriteStream(file);
      let size = 0;
      const onProgress = ({ done, total, finished }) => { if (finished) print('Heap snapshot prepared.'); else print(`Heap snapshot: ${done}/${total}`, false); };
      const onChunk = ({ chunk }) => { writer.write(chunk); print(`Writing snapshot: ${size += chunk.length}`, false); };
      HeapProfiler.on('reportHeapSnapshotProgress', onProgress);
      HeapProfiler.on('addHeapSnapshotChunk', onChunk);
      try {
        print('Heap snapshot: 0/0', false);
        await HeapProfiler.takeHeapSnapshot({ reportProgress: true });
        await new Promise((resolve) => writer.end(resolve));
        print(`Wrote snapshot: ${file}`);
      } finally {
        HeapProfiler.removeListener('reportHeapSnapshotProgress', onProgress);
        HeapProfiler.removeListener('addHeapSnapshotChunk', onChunk);
        snapshotting = null;
      }
    })();
  }

  // ---- commands: the names a program at the prompt sees, many of which act when they are read

  /** A prompt whose lines are evaluated in the program, until Ctrl+C. */
  function enterDebugRepl() {
    const listeners = repl.listeners('SIGINT'), { context } = repl;
    repl.removeAllListeners('SIGINT');
    leaveDebugRepl = () => {
      process.nextTick(() => { for (const l of listeners) repl.on('SIGINT', l); });
      repl.eval = controlEval;
      history.debug = repl.history;
      repl.history = history.control;
      repl.context = context;
      repl.setPrompt('debug> ');
      repl.displayPrompt();
      repl.removeListener('SIGINT', leaveDebugRepl);
      repl.removeListener('exit', leaveDebugRepl);
      leaveDebugRepl = null;
    };
    repl.on('SIGINT', leaveDebugRepl);
    repl.on('exit', leaveDebugRepl);
    repl.eval = debugEval;
    repl.context = {};
    history.control = repl.history;
    repl.history = history.debug;
    repl.setPrompt('> ');
    print('Press Ctrl+C to leave debug repl');
    return repl.displayPrompt();
  }
  const restart = async () => { await inspector.run(); await begin(); };
  const go = (how) => { resumed(); return Debugger[how](); };
  const commands = {
    get help() { return print(HELP); },
    get run() { return restart(); }, get restart() { return restart(); }, get kill() { return inspector.killChild(); },
    get cont() { return go('resume'); }, get next() { return go('stepOver'); }, get step() { return go('stepInto'); }, get out() { return go('stepOut'); }, get pause() { return Debugger.pause(); },
    get backtrace() { return frames; }, get breakpoints() { return listBreakpoints(); },
    exec(expr) { return exec(expr); },
    get profile() { return Profiler.start(); }, get profileEnd() { return Profiler.stop().then(({ profile }) => new Profile(profile)); }, get profiles() { return profiles; },
    takeHeapSnapshot,
    get watchers() { return formatWatchers().then((text) => print(text)); },
    watch(expr) { validateString(expr, 'expression'); watched.push(expr); },
    unwatch(expr) { const i = watched.indexOf(expr); watched.splice(i === -1 ? Number(expr) : i, 1); },
    get repl() { return enterDebugRepl(); },
    get version() { return Runtime.evaluate({ expression: 'process.versions.v8', contextId: 1, returnByValue: true }).then(({ result }) => print(result.value)); },
    scripts: listScripts, setBreakpoint, clearBreakpoint, setPauseOnExceptions,
    get breakOnException() { return setPauseOnExceptions('all'); }, get breakOnUncaught() { return setPauseOnExceptions('uncaught'); }, get breakOnNone() { return setPauseOnExceptions('none'); },
    list,
    setContextLineNumber(delta = 2) { currentFrame(); validateNumber(delta, 'delta', 1); contextLines = delta; print(`The contextLine has been changed to ${delta}.`); },
  };
  function fillContext(context) {
    for (const name of inspector.domainNames) Object.defineProperty(context, name, { __proto__: null, value: inspector[name], enumerable: true, configurable: true });
    for (const [name, d] of Object.entries(Object.getOwnPropertyDescriptors(commands))) for (const n of [name, kShortcuts[name]]) if (n !== undefined) Object.defineProperty(context, n, { __proto__: null, ...d });
  }

  /** After a connection was made: sets up what was wanted before, and lets the program begin. */
  async function begin() {
    const starts = Boolean(inspector.options?.script);
    wantsInitialRender = starts && process.env.NODE_INSPECT_RESUME_ON_START !== '1';
    if (starts) await waitForDebugger(client);
    await Runtime.enable();
    await Profiler.enable();
    await Profiler.setSamplingInterval({ interval: 100 });
    await Debugger.enable();
    await Debugger.setAsyncCallStackDepth({ maxDepth: 0 });
    await Debugger.setBlackboxPatterns({ patterns: [] });
    await Debugger.setPauseOnExceptions({ state: exceptionState });
    await restoreBreakpoints();
    await Runtime.runIfWaitingForDebugger();
    await null;
    wantsInitialRender = false;
    const render = initialRender;
    initialRender = undefined;
    await render;
  }
  return async function startRepl() {
    await begin();
    repl = require('repl').start({ prompt: 'debug> ', input: inspector.stdin, output: inspector.stdout, eval: controlEval, useGlobal: false, ignoreUndefined: true });
    fillContext(repl.context);
    repl.on('reset', fillContext);
    repl.defineCommand('interrupt', () => { repl.emit('SIGINT'); }); // what Ctrl+C does, for tests
    return repl;
  };
}
module.exports = createRepl;
