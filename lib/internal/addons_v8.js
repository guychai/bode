'use strict';
// What Node's C++ API (node.h) needs of the runtime's JavaScript: src/v8_env.blood calls these functions by name.
const { AsyncContextFrame } = require('internal/async_context');
const hooks = require('internal/async_hooks');
const { runThenTicks, triggerUncaughtException } = require('internal/task_queues');
const { genericNodeError } = require('internal/errors');
const { Buffer, constants: { MAX_STRING_LENGTH } } = require('buffer');
const { scopes } = require('internal/addons');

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
  for (const k in fields) if (fields[k] !== undefined) err[k] = fields[k];
  return err;
}

const functions = {
  __proto__: null,
  version: (name) => process.versions[name],
  flags: (text) => require('v8').setFlagsFromString(text),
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
  /** node::MakeCallback(): when nothing of the program runs below, ticks follow, and an error is reported here. */
  call(self, fn, args, id, trigger, resource, frame) {
    const outer = scopes.enter();
    let result, error, failed = false;
    const work = () => {
      const prior = enter(id, trigger, resource, frame);
      try { result = Reflect.apply(fn, self, args); } catch (err) { error = err; failed = true; }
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
  report: (message, trigger, name, error) => require('internal/process/report').trigger(message, trigger, name, error),

  // ---- encodings
  parseEncoding(value, preset) {
    if (typeof value !== 'string') return preset;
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
  bufferFrom: (text, encoding) => Buffer.from(text, kNames[encoding]),

  // ---- the environment
  stop: () => { process.reallyExit(process.exitCode ?? 1); },
  spin: () => { require('internal/loop').turnForAddons(); },
};

module.exports = (name, ...args) => functions[name](...args);
