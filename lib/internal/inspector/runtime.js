'use strict';
// The Runtime domain: evaluation, remote objects and what the console says.
const agent = require('internal/inspector/agent');
const { ProtocolError, LATER } = require('internal/inspector/protocol');
const { isObject } = require('internal/inspector/remote');
const log = require('internal/inspector/console');

const promiseThen = Promise.prototype.then;
const isPromise = (v) => typeof v === 'object' && v !== null && sys.promiseDetails(v) !== undefined;
function wrapOptions(p) {
  const how = p.serializationOptions?.serialization;
  if (p.serializationOptions !== undefined && typeof how !== 'string') throw new ProtocolError(-32602, 'Invalid parameters');
  if (how !== undefined && !['deep', 'json', 'idOnly'].includes(how)) throw new ProtocolError(-32602, `Unknown serializationOptions.serialization value ${how}`);
  return { group: p.objectGroup, preview: p.generatePreview, byValue: p.returnByValue || how === 'json', deep: how === 'deep' ? p.serializationOptions : undefined };
}

// ---- errors

let exceptions = 0;
/** What the protocol says of a value that was thrown. */
function exceptionDetails(session, err, context, options = {}, text = 'Uncaught') {
  // errors of the engine, and those that the library passes on, say themselves where they were thrown
  let at = sys.debugPlace(err, true);
  const vague = isObject(err) && sys.kindOf(err) === 'Error' && (at === undefined || agent.scriptOf(at[0])?.library === true);
  const all = session.runtimeEnabled || vague ? framesOf(err) : undefined, frames = session.runtimeEnabled ? all : undefined;
  if (vague && all?.[0] !== undefined) at = [all[0].scriptId, all[0].lineNumber, all[0].columnNumber]; else if (at !== undefined && isOurs(at[0])) at = undefined;
  const details = { exceptionId: ++exceptions, text, lineNumber: at?.[1] ?? frames?.[0]?.lineNumber ?? 0, columnNumber: at?.[2] ?? frames?.[0]?.columnNumber ?? 0 };
  if (at !== undefined) { if (at[0] !== undefined) details.scriptId = `${at[0]}`; } else if (frames?.[0] !== undefined) { details.scriptId = frames[0].scriptId; }
  if (frames !== undefined && frames.length > 0) details.stackTrace = { callFrames: frames };
  details.exception = session.objects.wrap(err, context, forThrown(err, options));
  return details;
}
/** The same for a promise that was rejected: V8 counts from 1 here, says where the error was made, and nothing of a place for what is no error. */
function rejectionDetails(session, err, context, options, inRepl) {
  const details = exceptionDetails(session, err, context, options, inRepl ? 'Uncaught' : 'Uncaught (in promise)'), top = framesOf(err)?.[0];
  if (top === undefined || !session.runtimeEnabled) { if (session.runtimeEnabled && isObject(err) && sys.kindOf(err) === 'Error') return details; if (top !== undefined && !inRepl) details.text += ` ${errorText(err)}`; delete details.scriptId; return Object.assign(details, { lineNumber: 0, columnNumber: 0 }); }
  if (!inRepl) details.text += ` ${errorText(err)}`;
  return Object.assign(details, { lineNumber: top.lineNumber + 1, columnNumber: top.columnNumber + 1, scriptId: top.scriptId });
}
function errorText(err) { try { return Reflect.apply(errorToString, err, []); } catch { return ''; } }
const errorToString = Error.prototype.toString;
/** What was thrown is never copied, and an error's stack says enough. */
const forThrown = (v, options) => ({ ...options, byValue: false, deep: undefined, preview: !(isObject(v) && sys.kindOf(v) === 'Error') });
const forRejected = (options) => ({ ...options, byValue: false, deep: undefined });
const isOurs = (id) => agent.scriptOf(id)?.url.startsWith('node:internal/inspector/') === true;
/** The call frames that an error's stack names. */
function framesOf(err) {
  let stack;
  try { stack = isObject(err) ? err.stack : undefined; } catch { return undefined; }
  if (typeof stack !== 'string') return undefined;
  const frames = [];
  agent.learnScripts();
  for (const line of stack.split('\n')) {
    const m = /^ {4}at (?:(.*) \()?(.*?):(\d+):(\d+)\)?$/.exec(line.replace(/\(eval at .*, /, '('));
    if (m === null) continue;
    const url = agent.toURL(m[2] === '<anonymous>' ? '' : m[2]);
    let id = '0';
    for (const s of agent.scripts.values()) if (s.url === url) id = `${s.id}`;
    frames.push({ functionName: (m[1] ?? '').replace(/^(?:async |new )+| \[as [^\]]*\]$/g, '').replace(/^.*\.(?=[^.]+$)/, '').replace(/^<anonymous>$/, ''), scriptId: id, url, lineNumber: m[3] - 1, columnNumber: m[4] - 1 });
  }
  return frames;
}
/** An exception that nobody caught, before the process ends. */
function uncaught(err, text = 'Uncaught') {
  agent.learnScripts();
  const details = new Map();
  const make = (session) => { const d = exceptionDetails(session, err, 1, { preview: true }, text), url = agent.scriptOf(d.scriptId)?.url; return { ...d, ...(url && { url }), executionContextId: 1 }; };
  log.add({ timestamp: performance.timeOrigin + performance.now(), exception: (session) => details.get(session) ?? details.set(session, make(session)).get(session) });
}

// ---- what the console of a client has besides the program's own names

let lastResult;
const commandLine = {
  __proto__: null,
  dir: (...args) => log.console.dir(...args), dirxml: (...args) => log.console.dirxml(...args), table: (...args) => log.console.table(...args), clear: () => log.console.clear(),
  profile: (title) => log.console.profile(title), profileEnd: (title) => log.console.profileEnd(title),
  keys: (o) => Object.keys(o), values: (o) => Object.values(o),
  debug: (f) => require('internal/inspector/debugger').breakOnCall(f, true), undebug: (f) => require('internal/inspector/debugger').breakOnCall(f, false),
  monitor() {}, unmonitor() {}, inspect: (o) => o, copy() {}, queryObjects: (c) => findObjects(typeof c === 'function' ? c.prototype : c),
};
let consoleRequire;
/** require() as if from a module in the current directory. */
function requireForConsole() {
  if (consoleRequire === undefined) {
    const Module = require('module'), path = require('path');
    const m = new Module('<inspector console>');
    m.paths = Module._nodeModulePaths(process.cwd());
    consoleRequire = require('internal/modules/cjs/loader').makeRequire?.(m) ?? Module.createRequire(path.join(process.cwd(), m.id));
  }
  return consoleRequire;
}
/** Runs `fn` while the global object has the names of the command line, where it has none of its own. */
function withCommandLine(global, fn, { inspected = [] }) {
  const added = [];
  const add = (name, get) => { if (name in global) return; Object.defineProperty(global, name, { __proto__: null, configurable: true, enumerable: false, get, set(v) { Object.defineProperty(global, name, { __proto__: null, value: v, writable: true, enumerable: true, configurable: true }); } }); added.push([name, get]); };
  for (const name of Object.keys(commandLine)) add(name, () => commandLine[name]);
  add('$_', () => lastResult);
  for (let i = 0; i < 5; i++) add(`$${i}`, () => (inspected[i] === undefined ? undefined : sys.heapObject(inspected[i])));
  add('require', requireForConsole);
  try { return fn(); } finally { for (const [name, get] of added) if (Object.getOwnPropertyDescriptor(global, name)?.get === get) delete global[name]; }
}

// ---- running code

/** Runs `fn(timeout)`; what it throws, and whether it was stopped, comes back with the result. */
function attempt(fn) {
  let out;
  try { out = { value: fn() }; } catch (err) { out = { thrown: true, value: err }; }
  if (sys.stopReason() !== 0) throw new ProtocolError(-32000, 'Execution was terminated');
  return out;
}
/** Runs the script in the context. */
function runScript(id, context, timeout) {
  if (timeout === undefined || timeout < 0) return sys.runScriptIn(id, context.realm, -1, false);
  return sys.runScriptIn(id, context.realm, Math.max(timeout, 1), false);
}
/** Runs it unless it changes something, for throwOnSideEffect. */
function runPure(target, self, args, timeout) {
  if (!knowsPure) { knowsPure = true; require('internal/inspector/pure').teach(); }
  return sys.debugPure(target, self, args, timeout);
}
let knowsPure = false;
const referrer = () => `${process.cwd()}/evaluate`;
/** Compiles text of a client; a syntax error shows only its message. */
function compile(text, name = '') {
  try { return sys.compileScript(text, name, referrer(), 0, 0); } catch (err) {
    if (isObject(err) && typeof err.stack === 'string') { const from = err.stack.indexOf(`${err.name}: ${err.message}`); if (from > 0) err.stack = err.stack.slice(from); }
    throw err;
  }
}

/** Answers with a result or an exception; with `awaitPromise`, once the promise is settled. */
function answer(session, { thrown, value }, context, p, reply, options = wrapOptions(p)) {
  if (thrown) return { result: session.objects.wrap(value, context.id, forThrown(value, options)), exceptionDetails: exceptionDetails(session, value, context.id, options) };
  if (p.awaitPromise) { settle(session, isPromise(value) ? value : new Promise((resolve) => resolve(value)), context, options, reply); return LATER; }
  const result = session.objects.wrap(value, context.id, options);
  if (p.objectGroup === 'console') lastResult = value;
  return { result };
}
function settle(session, promise, context, options, reply, unpack = (v) => v, inRepl = false) {
  const { fail } = reply;
  session.awaiting.add(fail);
  const done = (make) => (v) => { session.awaiting.delete(fail); try { reply(make(v)); } catch (err) { reply.fail(err instanceof ProtocolError ? err : new ProtocolError(-32000, err.message)); } };
  Reflect.apply(promiseThen, promise, [done((v) => ({ result: session.objects.wrap(unpack(v), context.id, options) })),
    done((err) => ({ result: session.objects.wrap(err, context.id, forRejected(options)), exceptionDetails: rejectionDetails(session, err, context.id, options, inRepl) }))]);
}

function evaluate(p, reply) {
  const context = agent.findContext(p.contextId, p.uniqueContextId), { expression } = p;
  let asynchronous = false, compiled = false;
  const run = () => {
    let id;
    if (p.replMode) {
      if (/\bawait\b/.test(expression)) { id = sys.compileAwait(expression, '', referrer(), false); asynchronous = id !== -1; }
      if (!asynchronous) id = compile(expression);
    } else id = compile(expression);
    compiled = true;
    if (p.replMode) sys.replMode(true);
    try { return p.throwOnSideEffect ? runPure(id, context.realm, undefined, p.timeout) : runScript(id, context, p.timeout); } finally { if (p.replMode) sys.replMode(false); }
  };
  const result = attempt(() => (p.includeCommandLineAPI ? withCommandLine(context.global, run, this) : run()));
  if (asynchronous && !result.thrown) { settle(this, result.value, context, wrapOptions(p), reply, (v) => { v = v?.[0] ?? v; if (p.objectGroup === 'console') lastResult = v; return v; }, true); return LATER; }
  if (p.replMode) { Reflect.apply(promiseThen, Promise.resolve(), [() => { const r = answer(this, result, context, { ...p, awaitPromise: false }, reply); if (result.thrown && compiled) r.result = this.objects.wrap(result.value, context.id, forRejected(wrapOptions(p))); if (result.thrown && compiled) r.exceptionDetails = rejectionDetails(this, result.value, context.id, wrapOptions(p), true); if (r !== LATER) reply(r); }]); return LATER; }
  return answer(this, result, context, p, reply);
}

/** The value of a CallArgument. */
function argument(session, a) {
  if (a === null || typeof a !== 'object') throw new ProtocolError(-32602, 'Invalid parameters');
  if (a.objectId !== undefined) return session.objects.find(a.objectId).value;
  if (a.unserializableValue !== undefined) {
    const u = a.unserializableValue;
    if (/^-?\d+n$/.test(u)) return BigInt(u.slice(0, -1));
    if (!['NaN', 'Infinity', '-Infinity', '-0'].includes(u)) throw new ProtocolError(-32000, 'Couldn\'t parse value object in call argument');
    return Number(u);
  }
  return a.value;
}
function callFunctionOn(p, reply) {
  if (p.objectId === undefined && p.executionContextId === undefined && p.uniqueContextId === undefined) throw new ProtocolError(-32602, 'Either objectId or executionContextId or uniqueContextId must be specified');
  const target = p.objectId === undefined ? undefined : this.objects.find(p.objectId);
  const context = target === undefined ? agent.findContext(p.executionContextId, p.uniqueContextId) : agent.findContext(target.context);
  const args = (p.arguments ?? []).map((a) => argument(this, a));
  const made = attempt(() => runScript(compile(`(${p.functionDeclaration})`), context));
  if (!made.thrown && typeof made.value !== 'function') throw new ProtocolError(-32000, 'Given expression does not evaluate to a function');
  const self = target === undefined ? context.global : target.value;
  return answer(this, made.thrown ? made : attempt(() => (p.throwOnSideEffect ? runPure(made.value, self, args) : Reflect.apply(made.value, self, args))), context, { objectGroup: target?.group, ...p }, reply);
}

/** All living objects with `prototype` in their chain. */
const findObjects = (prototype) => sys.objectsUnder(prototype);

const enabled = (session) => { if (!session.runtimeEnabled) throw new ProtocolError(-32000, 'Runtime agent is not enabled'); };
const kept = new Map(); // compiled by Runtime.compileScript: id -> context

const commands = {
  enable() {
    if (this.runtimeEnabled) return;
    this.runtimeEnabled = true;
    for (const c of agent.contexts()) this.notify('Runtime.executionContextCreated', { context: agent.describeContext(c) });
    agent.learnScripts();
    log.replay(this);
  },
  disable() { this.runtimeEnabled = false; for (const name of this.bindings) dropBinding(this, name); },
  evaluate, callFunctionOn,
  awaitPromise(p, reply) {
    const { value, context, group } = this.objects.find(p.promiseObjectId);
    if (!isPromise(value)) throw new ProtocolError(-32000, 'Could not find promise with given id');
    settle(this, value, agent.findContext(context), { ...wrapOptions(p), group }, reply);
    return LATER;
  },
  getProperties(p) { return this.objects.properties(this.objects.find(p.objectId), p, require('internal/inspector/debugger').functionScopes); },
  releaseObject({ objectId }) { this.objects.release(objectId); },
  releaseObjectGroup({ objectGroup }) { this.objects.releaseGroup(objectGroup); },
  runIfWaitingForDebugger() { agent.state.waiting = false; this.ready?.(); },
  discardConsoleEntries() { log.discard(); },
  globalLexicalScopeNames({ executionContextId }) { return { names: sys.lexicalNames(agent.findContext(executionContextId).realm) }; },
  compileScript(p) {
    enabled(this);
    const context = agent.findContext(p.executionContextId);
    let id;
    try { id = compile(p.expression, p.sourceURL); } catch (err) { return { exceptionDetails: exceptionDetails(this, err, context.id) }; }
    if (!p.persistScript) return {};
    const scriptId = `${sys.scriptNumber(id)}`;
    kept.set(scriptId, { id, context });
    return { scriptId };
  },
  runScript(p, reply) {
    enabled(this);
    if (!kept.has(p.scriptId)) throw new ProtocolError(-32000, 'No script with given id');
    const { id, context: own } = kept.get(p.scriptId), context = p.executionContextId === undefined ? own : agent.findContext(p.executionContextId);
    kept.delete(p.scriptId);
    const run = () => runScript(id, context);
    return answer(this, attempt(() => (p.includeCommandLineAPI ? withCommandLine(context.global, run, this) : run())), context, p, reply);
  },
  queryObjects({ prototypeObjectId, objectGroup }) {
    const { value, context } = this.objects.find(prototypeObjectId);
    if (!isObject(value)) throw new ProtocolError(-32000, 'Prototype should be instance of Object');
    return { objects: this.objects.wrap(findObjects(value), context, { group: objectGroup }) };
  },
  addBinding({ name, executionContextId }) {
    this.bindings.add(name);
    for (const c of executionContextId === undefined ? agent.contexts() : [agent.findContext(executionContextId)]) bind(c, name);
  },
  removeBinding({ name }) { dropBinding(this, name); },
  getIsolateId: () => ({ id: BigInt.asUintN(64, BigInt(agent.state.isolate)).toString(16) }),
  getHeapUsage() { const { heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage(); return { usedSize: heapUsed, totalSize: heapTotal, embedderHeapUsedSize: external, backingStorageSize: arrayBuffers }; },
  getExceptionDetails({ errorObjectId }) {
    const { value, context } = this.objects.find(errorObjectId);
    if (!isObject(value) || sys.kindOf(value) !== 'Error') throw new ProtocolError(-32000, 'errorObjectId is not a JS error object');
    return { exceptionDetails: exceptionDetails(this, value, context) };
  },
  setAsyncCallStackDepth({ maxDepth }) { return require('internal/inspector/debugger').commands.setAsyncCallStackDepth.call(this, { maxDepth }); },
  setCustomObjectFormatterEnabled() { enabled(this); },
  setMaxCallStackSizeToCapture({ size }) { if (size < 0) throw new ProtocolError(-32000, 'maxCallStackSizeToCapture should be non-negative'); agent.state.maxStack = size; },
  terminateExecution() { sys.debugTerminate(true); },
};

/** A global function that tells clients of its calls. */
function bind({ id, global }, name) {
  Object.defineProperty(global, name, { __proto__: null, configurable: true, writable: true, enumerable: true, value: Object.defineProperty((payload) => {
    if (typeof payload !== 'string') throw new TypeError('Invalid arguments: should be exactly one string.');
    for (const s of agent.sessions) if (s.runtimeEnabled && s.bindings.has(name)) s.notify('Runtime.bindingCalled', { name, payload, executionContextId: id });
  }, 'name', { value: name }) });
}
function dropBinding(session, name) { session.bindings.delete(name); }

module.exports = { runPure, compile, commands, exceptionDetails, answer, attempt, argument, uncaught, withCommandLine, commandLine, requireForConsole };
