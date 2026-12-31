'use strict';
// What Node's C++ API (node.h) needs of the runtime's JavaScript: src/v8_env.blood calls these functions by name.
const { AsyncContextFrame } = require('internal/async_context');
const hooks = require('internal/async_hooks');
const { runThenTicks, triggerUncaughtException } = require('internal/process/task_queues');
const { genericNodeError } = require('internal/errors');
const { Buffer, constants: { MAX_STRING_LENGTH } } = require('buffer');
const { scopes, host } = require('internal/addons');

// enum node::encoding
const kNames = ['ascii', 'utf8', 'base64', 'ucs2', 'latin1', 'hex', 'buffer', 'base64url'];
const kBuffer = 6;

/** Enters an async context: an id of 0 is none, which hooks do not hear of. */
function enter(id, trigger, resource, frame) {
  const prior = AsyncContextFrame.exchange(frame);
  if (id > 0) hooks.emitBefore(id, trigger, resource); else hooks.pushAsyncContext(id, trigger, resource);
  return prior;
}
function leave(id, prior, failed) {
  if (id > 0 && !failed) hooks.emitAfter(id); else if (hooks.hasAsyncIdStack()) hooks.popAsyncContext(id);
  AsyncContextFrame.exchange(prior);
}

const errnoName = (n) => { const { errno } = require('os').constants; return Object.keys(errno).find((k) => errno[k] === n) ?? ''; };
function described(err, fields) {
  for (const k of Object.keys(fields)) if (fields[k] !== undefined) err[k] = fields[k];
  return err;
}

let kept = 0; // what the event loop had when another environment was loaded

const functions = {
  __proto__: null,
  version: (name) => process.versions[name],
  flags: (text) => require('v8').setFlagsFromString(text),
  /** Whether AsyncLocalStorage uses the engine's frames. bode always does, but addons ask for it. */
  hasFrames: () => require('internal/options').getOption('--async-context-frame') !== false,
  heapLimit: () => require('v8').getHeapStatistics().heap_size_limit,
  contextAwareOnly: () => require('internal/options').getOption('--force-context-aware') === true,

  // ---- async contexts
  executionAsyncId: hooks.executionAsyncId,
  triggerAsyncId: hooks.triggerAsyncId,
  frame: () => AsyncContextFrame.current(),
  init(resource, name, trigger) {
    if (trigger === -1) trigger = hooks.getDefaultTriggerAsyncId();
    const id = hooks.newAsyncId();
    hooks.emitInit(id, name, trigger, resource);
    return [id, trigger];
  },
  destroy: (id) => { hooks.emitDestroy(id); },
  /**
   * node::MakeCallback(): when nothing of the program runs below, ticks follow, and an error is reported here.
   * With the name of a method the result is in an array, or undefined when there is none.
   */
  call(self, fn, args, id, trigger, resource, frame) {
    const outer = scopes.enter();
    let result, error, failed = false;
    const work = () => {
      const prior = enter(id, trigger, resource, frame);
      try {
        const named = typeof fn === 'string';
        if (named) {
          fn = self[fn];
          if (typeof fn !== 'function') { leave(id, prior, false); return; }
        }
        const { withoutContext } = require('internal/loop'); // the module `domain` is in use
        result = id === 0 && withoutContext !== undefined ? withoutContext(fn, self, args) : Reflect.apply(fn, self, args);
        if (named) result = [result];
      } catch (err) { error = err; failed = true; }
      if (failed && outer) { triggerUncaughtException(error, false); AsyncContextFrame.exchange(prior); return; }
      leave(id, prior, failed);
    };
    try { if (outer) runThenTicks(work); else work(); } finally { scopes.leave(outer); }
    if (failed && !outer) throw error;
    return result;
  },
  /** node::CallbackScope */
  open(resource, id, trigger) {
    const outer = scopes.enter();
    return { outer, id, prior: enter(id, trigger, resource, undefined) };
  },
  close({ outer, id, prior }, failed) {
    const end = () => leave(id, prior, failed);
    try { if (outer && !failed) runThenTicks(end); else end(); } finally { scopes.leave(outer); }
  },

  // ---- errors
  errno(n, syscall, message, path, text) {
    const code = errnoName(n);
    const err = new Error(`${code}, ${message || text}${path === undefined ? '' : ` '${path}'`}`);
    return described(err, { errno: n, code, path, syscall });
  },
  uv(n, syscall, message, path, dest) {
    const [code, text] = require('util').getSystemErrorMap().get(n) ?? [`Unknown system error ${n}`, `Unknown system error ${n}`];
    let m = `${code}: ${message || text}, ${syscall}`;
    if (path !== undefined) m += ` '${path}'`;
    if (dest !== undefined) m += ` -> '${dest}'`;
    return described(new Error(m), { errno: n, code, syscall, path, dest });
  },
  signal: (n) => { const { signals } = require('os').constants; return Object.keys(signals).find((k) => signals[k] === n) ?? ''; },
  /** `running` is false when there is no stack to show, `threaded` when the report belongs to no thread. */
  report(message, trigger, name, error, running, threaded) {
    const report = require('internal/process/report');
    return report.trigger(message, trigger, name, error ?? (running ? report.stackBelow(host) : undefined), threaded ? undefined : null);
  },
  /** node::GetNodeReport() */
  reportText(message, trigger, error, running) {
    const report = require('internal/process/report');
    return `${JSON.stringify(report.make(message, trigger, null, error ?? (running ? report.stackBelow(host) : undefined)), null, 2)}\n`;
  },

  // ---- encodings
  parseEncoding(value, preset) {
    if (typeof value !== 'string' || value === '') return preset;
    const name = value.toLowerCase();
    if (name === 'buffer') return kBuffer;
    if (name === 'ascii') return 0;
    const known = require('internal/util').normalizeEncoding(name);
    if (known === undefined) return preset;
    return known === 'utf16le' ? 3 : kNames.indexOf(known);
  },
  /** Fails when `n` bytes in an encoding are too many for a string. */
  tooLong(n, encoding) {
    const length = [n, 0, n * 4 / 3, n / 2, n, n * 2, 0, n * 4 / 3][encoding];
    if (length > MAX_STRING_LENGTH) throw genericNodeError(`Cannot create a string longer than 0x${MAX_STRING_LENGTH.toString(16)} characters`, { code: 'ERR_STRING_TOO_LONG' });
  },
  encode(bytes, encoding) {
    const b = Buffer.from(bytes);
    return encoding === kBuffer ? b : b.toString(kNames[encoding]);
  },
  decode: (value, encoding) => (ArrayBuffer.isView(value) ? value : Buffer.from(`${value}`, kNames[encoding === kBuffer ? 1 : encoding])),
  /** node::DecodeBytes(): room that is always enough. */
  decodedSize(value, encoding) {
    if (ArrayBuffer.isView(value)) return value.byteLength;
    const text = `${value}`, n = text.length;
    return [n, 0, Math.ceil(n / 3) * 4, n * 2, n, n >>> 1, 0, Math.ceil(n * 4 / 3)][encoding] || Buffer.byteLength(text);
  },
  bufferFrom: (text, encoding) => Buffer.from(text, kNames[encoding]),

  // ---- the environment
  /** A realm for node::NewContext(). */
  context: () => sys.newRealm(undefined, true, false, 'vm:none', (g, start, compile) => require('internal/realm').installContext(g, start, compile))[0],
  register(global, realm, name, origin) { require('internal/vm').adopt(global, global, realm, name, origin); },
  unregister(global) { require('internal/vm').contexts.delete(global); },
  /** node::LoadEnvironment(): a script gets `process` and `require`. */
  load(global, realm, code) {
    const { contexts, adopt } = require('internal/vm');
    if (global !== globalThis && !contexts.has(global)) adopt(global, global, realm, '', '');
    const parsingContext = global === globalThis ? undefined : global;
    const run = require('vm').compileFunction(code, ['process', 'require'], { filename: 'node:embedder_main', parsingContext });
    let result;
    kept = process.getActiveResourcesInfo().length;
    runThenTicks(() => { result = run(process, require('module').createRequire(process.execPath)); });
    return result;
  },
  /** The loop of another environment is ours: it turns until what was there before is all that is left. */
  spinOther() {
    const loop = require('internal/loop'), before = kept;
    while (process.getActiveResourcesInfo().length > before) loop.runLoopOnce();
  },
  snapshot: () => require('internal/profiler').heapSnapshot(),
  profileStart: (...args) => require('internal/addons_profile').start(...args),
  profileStop: (which) => require('internal/addons_profile').stop(which),
  profileText: (block) => require('internal/addons_profile').text(block),
  profileDispose: () => { require('internal/addons_profile').dispose(); },
  heapStart: (...args) => require('internal/addons_profile').heapStart(...args),
  heapProfile: () => require('internal/addons_profile').heapProfile(),
  heapStop: () => { require('internal/addons_profile').heapStop(); },
  stop: () => { process.reallyExit(process.exitCode ?? 1); },
  spin: () => { require('internal/loop').turnForAddons(); },
};

module.exports = (name, ...args) => functions[name](...args);
