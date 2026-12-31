'use strict';
// process.nextTick, microtasks and unhandled rejections.
const { validateFunction } = require('internal/validators');
const { AsyncContextFrame, cell } = require('internal/async_context');
const hooks = require('internal/async_hooks');
const { Queue, listOf } = require('internal/queue');
const { newAsyncId, getDefaultTriggerAsyncId, emitInit, emitBefore, emitAfter, emitDestroy } = hooks;

class TickObject { constructor(callback, args) { this.callback = callback; this.args = args; } }

// The ticks that wait, each with its successor in `next`.
let first = null, last = null;
// Those that have run, for the next ones: no one else gets hold of them.
const SPARE_MOST = 100;
let spare = null, spares = 0;
// Up to two arguments, `a` and `b`, need no list. (Eight properties: with more, a tick takes twice the memory.)
const kNone = { __proto__: null }; // no argument here
const kList = { __proto__: null }; // in `b`: all are in the list `a`

function nextTick(callback) {
  validateFunction(callback, 'callback');
  if (process._exiting) return;
  const n = arguments.length;
  let a = kNone, b = kNone;
  if (n > 1) {
    if (n < 4) { a = arguments[1]; if (n === 3) b = arguments[2]; } else {
      a = [arguments[1], arguments[2], arguments[3]];
      b = kList;
      for (let i = 4; i < n; i++) a = [...a, arguments[i]];
    }
  }
  const id = newAsyncId(), trigger = getDefaultTriggerAsyncId();
  let resource;
  if (hooks.initHooksExist()) {
    let args = listOf(n, arguments[1], arguments[2], arguments[3]);
    for (let i = 4; i < n; i++) args = [...args, arguments[i]];
    emitInit(id, 'TickObject', trigger, resource = new TickObject(callback, args));
  }
  let tick = spare;
  if (tick === null) tick = { callback, a, b, frame: cell.frame, id, trigger, resource, next: null };
  else {
    spare = tick.next;
    spares--;
    tick.callback = callback; tick.a = a; tick.b = b; tick.frame = cell.frame; tick.id = id; tick.trigger = trigger; tick.resource = resource; tick.next = null;
  }
  if (last === null) first = tick; else last.next = tick;
  last = tick;
}

/**
 * Without ticks, promise reactions run directly from the loop, with nothing of it in their traces.
 * Jobs without an async context run without one, but the one that was there before stays: that of a callback that threw, for example.
 */
function drainMicrotasks() {
  if (!cell.jobs) return;
  const prior = cell.frame;
  cell.frame = undefined;
  sys.runMicrotasks();
  cell.frame = prior;
}
sys.setStackFloor(drainMicrotasks, runThenTicks, runTicks);

/** Runs after every callback from the event loop: ticks, then microtasks, until both are empty. */
function processTicksAndRejections() {
  if (first === null) {
    drainMicrotasks();
    if (first === null && !processRejections()) return;
  }
  do {
    while (first !== null) {
      const tick = first, { callback, a, b, frame, id, trigger, resource, next } = tick;
      first = next;
      if (next === null) last = null;
      if (spares < SPARE_MOST) {
        tick.callback = tick.a = tick.b = tick.frame = tick.resource = undefined;
        tick.next = spare;
        spare = tick;
        spares++;
      }
      emitBefore(id, trigger, resource);
      const prior = cell.frame;
      cell.frame = frame;
      try {
        if (a === kNone) callback(); else if (b === kNone) callback(a); else if (b !== kList) callback(a, b); else callback(...a);
        emitDestroy(id);
        emitAfter(id);
      } catch (err) { // (the context of a callback that throws stays the current one, as in Node)
        emitDestroy(id);
        triggerUncaughtException(err, false);
        return; // the others wait for the next turn, see handled()
      }
      cell.frame = prior;
    }
    if (cell.jobs) { // (as drainMicrotasks, but after ticks this function is seen in traces, as in Node)
      const prior = cell.frame;
      cell.frame = undefined;
      sys.runMicrotasks();
      cell.frame = prior;
    }
  } while (first !== null || processRejections());
}

// Tasks that were queued one right after another, with no other job in between, are one job for the engine, and a list here. The engine sets `cell.jobs` to
// true with each job; 1 says that the last one is that of `lastTask`.
let lastTask = null;
let spareTask = null; // one that has run, for the next one

let again; // what was caught and is reported: for an error the place where it was made is shown then

/** Runs `task` and those that follow it. They were queued without an async context, and run without one. */
function runMicrotask(task) {
  for (;;) {
    const { callback } = task;
    try { callback(); } catch (err) { again = err; triggerUncaughtException(err, false); }
    const { next } = task;
    if (next === null) break;
    task.callback = undefined;
    task.next = null; // (the job refers to the first one, and must not keep all others)
    spareTask = task;
    task = next;
    cell.frame = undefined;
  }
  if (lastTask === task) lastTask = null;
}
function queueMicrotask(callback) {
  validateFunction(callback, 'callback');
  // (nobody could tell this from the resource that Node makes otherwise)
  if (cell.frame !== undefined || hooks.enabledHooksExist()) return queueInScope(callback);
  let task = spareTask;
  if (task === null) task = { callback, next: null }; else { task.callback = callback; spareTask = null; }
  if (cell.jobs === 1 && lastTask !== null) lastTask.next = task;
  else {
    sys.enqueueMicrotask(runMicrotask, task);
    cell.jobs = 1;
  }
  lastTask = task;
}
function queueInScope(callback) {
  const wrap = new hooks.AsyncWrap('Microtask');
  sys.enqueueMicrotask(function runMicrotask() {
    const prior = AsyncContextFrame.current();
    try { wrap.run(callback); } catch (err) { again = err; triggerUncaughtException(err, false); AsyncContextFrame.exchange(prior); } finally { wrap.destroy(); }
  });
}

// ---- rejections

const maybeUnhandled = new Map();
const pendingUnhandled = new Queue(); // promises
const asyncHandled = new Queue(); // promises, with the warning
let lastId = 0;

const { tracing, record } = require('internal/trace_events');
let unhandled = 0, handledAfter = 0; // counted for trace events
/** The warning of a promise that was handled after its rejection had been reported. `handled` is an error of the moment when that was done, whose trace follows the frame of here. */
function handledRejection(uid, handled) {
  const warning = new Error(`Promise rejection was handled asynchronously (rejection id: ${uid})`);
  warning.name = 'PromiseRejectionHandledWarning';
  const here = /\n    at .*/.exec(warning.stack)?.[0] ?? '';
  warning.stack = `${warning.name}: ${warning.message}${here}${handled ? String(handled.stack).slice('Error'.length) : ''}`;
  return warning;
}
function takeRejections() {
  if (!cell.rejections) return;
  const events = sys.takeRejections();
  if (events.length > 0 && tracing.on) {
    for (let i = 0; i < events.length; i += 4) {
      const pairs = events[i + 1] === undefined ? events[i + 3] : 0;
      if (events[i]) handledAfter += pairs || 1; else unhandled++;
      unhandled += pairs;
    }
    record('C', 'node.promises.rejections', 'rejections', undefined, { unhandled, handledAfter });
  }
  for (let i = 0; i < events.length; i += 4) {
    const promise = events[i + 1];
    if (promise === undefined) lastId += events[i + 3]; // (rejected and handled in the same turn, so many times)
    else if (!events[i]) {
      maybeUnhandled.set(promise, { reason: events[i + 2], uid: ++lastId, warned: false, frame: events[i + 3] });
      pendingUnhandled.add(promise);
    } else {
      const info = maybeUnhandled.get(promise);
      if (info === undefined) continue;
      maybeUnhandled.delete(promise);
      if (info.warned) {
        const warning = handledRejection(info.uid, events[i + 3]);
        warning.id = info.uid;
        asyncHandled.add(promise, warning);
      }
    }
  }
}

/** Reports rejections nobody handled in this turn. True when more ticks may be needed. */
function processRejections() {
  takeRejections();
  if (!pendingUnhandled.waiting && !asyncHandled.waiting) return first !== null;
  let again = asyncHandled.waiting;
  for (let e = asyncHandled.take(); e !== null; e = e.next) {
    const { item: promise, args: warning } = e;
    try { if (!process.emit('rejectionHandled', promise)) process.emitWarning(warning); } catch (err) { triggerUncaughtException(err, false); }
  }
  const mode = require('internal/options').getOption('--unhandled-rejections') || 'throw';
  for (let e = pendingUnhandled.take(); e !== null; e = e.next) {
    const promise = e.item, info = maybeUnhandled.get(promise);
    if (info === undefined) continue;
    info.warned = true;
    const { reason, uid } = info;
    const domain = require('events').usingDomains ? Object.getOwnPropertyDescriptor(promise, 'domain')?.value : undefined;
    const emit = () => (domain ? domain.emit('error', reason) : process.emit('unhandledRejection', reason, promise));
    const prior = AsyncContextFrame.exchange(info.frame);
    const ids = hooks.promiseIds(promise);
    if (ids !== undefined) hooks.pushAsyncContext(ids[0], ids[1], promise);
    try {
      if (mode === 'strict') {
        triggerUncaughtException(asError(reason), true);
        if (!emit()) warnUnhandled(uid, reason);
      } else if (mode === 'warn') { emit(); warnUnhandled(uid, reason); }
      else if (mode === 'none') emit();
      else if (mode === 'warn-with-error-code') {
        if (!emit()) { warnUnhandled(uid, reason); process.exitCode = 1; }
      } else if (!emit()) triggerUncaughtException(asError(reason), true);
    } catch (err) { triggerUncaughtException(err, false); } finally { AsyncContextFrame.exchange(prior); }
    if (ids !== undefined && hooks.hasAsyncIdStack()) hooks.popAsyncContext(ids[0]);
    again = true;
  }
  return again || first !== null;
}

/** A text for any value, without running code of the program. */
function describe(value) {
  if (typeof value === 'symbol') return `Symbol(${value.description ?? ''})`;
  if (typeof value === 'function') return Function.prototype.toString.call(value);
  if (value === null || typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return '[object Array]';
  for (let o = value; o !== null; o = Object.getPrototypeOf(o)) {
    const { value: make } = Object.getOwnPropertyDescriptor(o, 'constructor') ?? {};
    if (typeof make === 'function' && make.name) return `#<${make.name}>`;
  }
  return '[object Object]';
}
function asError(reason) {
  const { isErrorLike, codes } = require('internal/errors');
  if (isErrorLike(reason)) return reason;
  const shown = describe(reason);
  const err = new Error('This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch().' +
    ` The promise rejected with the reason "${shown}".`);
  void codes;
  Object.defineProperty(err, 'name', { value: 'UnhandledPromiseRejection', configurable: true, writable: true, enumerable: false });
  Error.captureStackTrace(err, asError);
  err.code = 'ERR_UNHANDLED_REJECTION';
  return err;
}

function warnUnhandled(uid, reason) {
  const warning = new Error('Unhandled promise rejection. This error originated either by throwing inside of an async function without a catch block, ' +
    'or by rejecting a promise which was not handled with .catch(). To terminate the node process on unhandled promise rejection, use the CLI flag `--unhandled-rejections=strict` ' +
    `(see https://nodejs.org/api/cli.html#cli_unhandled_rejections_mode). (rejection id: ${uid})`);
  warning.name = 'UnhandledPromiseRejectionWarning';
  try {
    if (require('internal/errors').isErrorLike(reason)) { warning.stack = reason.stack; process.emitWarning(reason.stack, 'UnhandledPromiseRejectionWarning'); }
    else process.emitWarning(describe(reason), 'UnhandledPromiseRejectionWarning');
  } catch { /* ignored */ }
  process.emitWarning(warning);
}

// ---- uncaught exceptions

let captureCallback = null;
function setUncaughtExceptionCaptureCallback(fn) {
  const { codes: { ERR_INVALID_ARG_TYPE, ERR_UNCAUGHT_EXCEPTION_CAPTURE_ALREADY_SET } } = require('internal/errors');
  if (fn === null) { captureCallback = null; return; }
  if (typeof fn !== 'function') throw new ERR_INVALID_ARG_TYPE('fn', ['Function', 'null'], fn);
  if (captureCallback !== null) throw new ERR_UNCAUGHT_EXCEPTION_CAPTURE_ALREADY_SET();
  captureCallback = fn;
}

/** --abort-on-uncaught-exception: a core dump, unless a capture callback (a domain's) takes the error. */
function abortIfAsked(err) {
  if (process._isWorker || captureCallback !== null || !require('internal/options').getOption('--abort-on-uncaught-exception')) return;
  sys.rawDebug(`Uncaught:\n${typeof err?.stack === 'string' ? err.stack : String(err)}\n`);
  process.abort();
}
/** Callbacks asked, newest first, when there is no other; one returns true if the error was its own. */
let helpers = [];
function addUncaughtExceptionCaptureCallback(fn) {
  require('internal/validators').validateFunction(fn, 'fn');
  helpers = [fn, ...helpers];
}

let errorsHandled = 0;
/** After an error someone took care of, ticks run in the next turn of the loop, so that errors in them cannot keep it from turning. */
function handled() {
  errorsHandled++;
  hooks.unwindAfterError();
  require('internal/timers').setImmediate(processTicksAndRejections);
}
/** Runs ticks from the loop, after a callback. */
function runTicks() { Reflect.apply(processTicksAndRejections, process, []); }
/** Runs `work` from the loop, then ticks unless it failed. */
function runThenTicks(work, a, b, c, d, e) {
  const before = errorsHandled;
  work(a, b, c, d, e);
  if (errorsHandled === before) runTicks();
  return errorsHandled === before;
}

function triggerUncaughtException(err, fromPromise) {
  abortIfAsked(err);
  if (typeof process._fatalException !== 'function') { printUncaught(err, fromPromise); process.reallyExit(6); }
  const type = fromPromise ? 'unhandledRejection' : 'uncaughtException';
  try {
    process.emit('uncaughtExceptionMonitor', err, type);
    if (captureCallback !== null) { captureCallback(err); return handled(); }
    if (helpers.some((fn) => fn(err) === true)) { return handled(); }
    if (process.emit('uncaughtException', err, type)) { return handled(); }
  } catch (e) {
    abortIfAsked(e);
    if (!process._reportUncaught) {
      printUncaught(e);
      process.reallyExit(7);
    }
    err = e;
    fromPromise = false;
  }
  try {
    if (!process._exiting) {
      process._exiting = true;
      process.exitCode = 1;
      process.emit('exit', 1);
    }
  } catch { /* nothing to be done */ }
  require('internal/inspector/hooks').uncaught?.(err, fromPromise ? 'Uncaught (in promise)' : 'Uncaught');
  if (!process._reportUncaught) {
    printUncaught(err, fromPromise);
    require('internal/process/report').uncaught(err);
  }
  process._reportUncaught?.(err);
  process.reallyExit(process.exitCode ?? 1);
}

/** Whether the stack begins with the place already. (That of a syntax error in TypeScript has lines around it.) */
const isDecorated = (stack, code) => typeof stack === 'string' && (/^[^\n]*:\d+\n[^\n]*\n(?:[ \t]*(?:\^|\n\n|\n[^\n]+\n\n)|[ \t]{1020}\n)/.test(stack) || /^ERR_(?:UNSUPPORTED|INVALID)_TYPESCRIPT_SYNTAX$/.test(code) && /^[^\n]*:\d+\n/.test(stack));
const caret = (line, column) => `${line}\n${`${line.slice(0, Math.min(column - 1, 1020)).replace(/[^\t]/g, ' ')}^`.slice(0, 1020)}\n`; // Node has room for so many

/** The same for a line with characters that take two columns, as Node prints original source lines. */
const wideCaret = (line, column) => `${line}\n${[...line.slice(0, column - 1)].map((c) => (c === '\t' ? c : ' '.repeat(require('internal/inspect').getStringWidth(c)))).join('')}^\n`;

/** "file:line", the text of the line and a caret under the place where `err` was thrown or, for a rejection, made. */
function placeOf(err, stack, thrown) {
  const maps = require('internal/options').getOption('--enable-source-maps') ? require('internal/source_map') : undefined;
  if (thrown !== undefined) {
    const [file = '<anonymous_script>', number, line, column, inLine] = thrown;
    const original = maps?.originalPlace(file, number, inLine - 1);
    if (original !== undefined) return `${original[0]}:${original[1]}\n${wideCaret(original[2], original[3])}`;
    if (file.startsWith('wasm:') || line === '') return `${file}:${number}\n\n`;
    if (thrown[0] === undefined && column > line.length) return `${file}:${number}\n${line}\n`; // JSON that ends too soon
    return `${file}:${number}\n${caret(line, column)}`;
  }
  if (stack === undefined) return '';
  const top = (require('internal/errors').hiddenFrames.get(err) ?? stack).split('\n').find((l) => l.startsWith('    at ') && !l.endsWith('<anonymous>)')); // built-in functions have no lines
  const library = /^    at (?:.*\()?node:([\w/]+):(\d+):(\d+)\)?$/.exec(top);
  if (library) {
    const [, file, number, column] = library, line = sys.compileBuiltin(file)?.split('\n')[number - 1];
    if (line !== undefined) return `node:${file}:${number}\n${line.length < 200 ? caret(line, column) : ''}`;
  }
  const [, script, number, column] = /^    at (?:.* \()?([^\s/(][^(]*?):(\d+):(\d+)\)?$/.exec(top) ?? [];
  if (script !== undefined && !script.includes('://') && !script.startsWith('node:')) {
    const line = sys.scriptLine(script, Number(number));
    if (line !== undefined) return `${script}:${number}\n${caret(line, Number(column))}`;
  }
  const site = /\n    at (?:.*\()?((?:\w+:\/\/)?\/[^\n]*?):(\d+):(\d+)\)?/.exec(stack);
  if (!site) return '';
  const file = (site[1].startsWith('file://') ? decodeURIComponent(site[1].slice(7)) : site[1]).replace(/[?#].*$/, '');
  // (the program writes what the stack says, and with it could have any file read)
  const permission = require('internal/process/permission'), read = () => (permission.allows('fs.read', file) || permission.audit ? sys.readFileText(file) : undefined);
  const line = (maps?.knownText(site[1]) ?? read())?.split?.('\n')[site[2] - 1] ?? sys.scriptLine(site[1], Number(site[2]));
  return line !== undefined ? `${site[1]}:${site[2]}\n${caret(line, site[3])}` : '';
}

/** An object that the code of -e has thrown: Node puts the place in front of it as for errors. */
const evaluated = { error: undefined };
/** Prints an uncaught error the way Node does: location, source line, stack, version. */
function printUncaught(err, fromPromise) {
  require('internal/util').standardStreams.finish?.(); // what the program has written comes first
  const { inspect } = require('internal/inspect');
  let text = '';
  const isError = sys.kindOf(Object(err)) === 'Error', isObject = (err !== null && typeof err === 'object') || typeof err === 'function';
  const traceUncaught = require('internal/options').getOption('--trace-uncaught');
  // before a getter of the error throws something else
  const thrown = fromPromise || (isError && err === again) ? undefined : sys.throwLine(err), throwSites = traceUncaught ? sys.throwSites(err) : [];
  try {
    let stack, readable = isObject;
    try { stack = isObject ? err.stack : undefined; } catch { readable = false; }
    if (!isDecorated(stack, isError ? Object.getOwnPropertyDescriptor(err, 'code')?.value : undefined)) text = placeOf(err, isError && typeof stack === 'string' ? stack : undefined, thrown);
    if (isError && Array.isArray(err.topLevelAwaitLocations)) {
      text = err.topLevelAwaitLocations.map((l) => `${decodeURIComponent(l.url.replace(/^file:\/\//, ''))}:${l.line}\n\n${l.sourceLine}\n${' '.repeat(l.column - 1)}^\n`).join('\n');
    }
    if (text !== '') text = isError || (isObject && err === evaluated.error) ? `${text}\n` : `\n${text}`;
    const from = isError ? err[Symbol.for('nodejs.unhandledErrorStack')] : undefined;
    if (readable) {
      let colors = inspect.defaultOptions.colors;
      try { colors ||= require('internal/tty').shouldColorize(process.stderr); } catch { /* no stderr */ }
      if (from && typeof stack === 'string') {
        err.stack = `${stack}\nEmitted 'error' event${from.name === 'EventEmitter' ? '' : ` on ${from.name} instance`} at:\n${from.capture.stack.split('\n').slice(1).join('\n')}`; // written only now, as in Node: what the functions are called may have changed
      }
      // a script that builds a snapshot runs before the runtime decorates errors
      if (isError && typeof stack === 'string' && require('internal/snapshot').isBuilding()) return void sys.rawDebug(`${text}${stack.replace(/^(\w+) \[\w+\]:/, '$1:')}\n`);
      text += inspect(err, { colors, customInspect: false, depth: Math.max(inspect.defaultOptions.depth, 5) });
    } else {
      if (typeof err !== 'symbol') text += String(err);
      if (!traceUncaught) text += `\n(Use \`${require('path').basename(process.argv0 || 'node', '.exe')} --trace-uncaught ...\` to show where the exception was thrown)`;
    }
    if (traceUncaught) {
      const sites = [];
      for (let i = 0; i < throwSites.length; i += 10) sites.push(throwSites.slice(i, i + 10));
      if (sites.length > 0) text += `\nThrown at:${sites.map((s) => `\n    at ${s[2] ? `${s[2]} (${s[3]}:${s[4]}:${s[5]})` : `${s[3]}:${s[4]}:${s[5]}`}`).join('')}\n`;
    }
  } catch { try { text += String(err); } catch { text += '<toString() threw exception>'; } }
  sys.rawDebug(require('internal/options').getOption('--extra-info-on-fatal-exception') === false ? `${text}\n` : `${text}\n\nNode.js ${process.version}\n`);
}

module.exports = {
  placeOf, isDecorated, evaluated,
  reporters: [processTicksAndRejections], // catch what a program throws only to report it: no handlers for a debugger
  nextTick, processTicksAndRejections, runThenTicks, runTicks, queueMicrotask, triggerUncaughtException, setUncaughtExceptionCaptureCallback, addUncaughtExceptionCaptureCallback,
  hasUncaughtExceptionCaptureCallback: () => captureCallback !== null,
};
