'use strict';
// Web Locks (https://w3c.github.io/web-locks/). Who holds which lock and who waits for it is known to src/web_locks.blood, for all threads.
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_VALUE, ERR_INVALID_THIS } } = require('internal/errors');
const { kEnumerableProperty } = require('internal/util');
const { validateAbortSignal, validateFunction, validateObject } = require('internal/validators');
const DOMException = require('internal/domexception');
const dc = require('diagnostics_channel');
const loop = require('internal/loop');
const { state } = require('internal/worker');

const kCreate = Symbol('kCreate');
const channels = Object.fromEntries(['start', 'grant', 'miss', 'end'].map((k) => [k, dc.channel(`locks.request.${k}`)]));
const publish = (event, message) => { if (channels[event].hasSubscribers) channels[event].publish(message); };

const requests = new Map(); // id -> { name, mode, clientId, settle, stolen, lost }
let lastId = 0;
let inbox = -1; // readable when another thread has granted a lock or stolen one
require('internal/moment').holds({ forget() { inbox = -1; } });
function tell(note) {
  const r = requests.get(Math.floor(note / 2));
  if (r === undefined) return;
  if (note % 2 === 0) r.settle('granted');
  else { r.lost = true; r.stolen?.(); }
}
function hear() { for (let note; (note = sys.lockTake(false)) !== undefined;) tell(note); }
/** What others have done: each lock is a callback of its own, with the promises that it settles. */
function woken() { for (let note, first = true; (note = sys.lockTake(first)) !== undefined; first = false) loop.makeCallback(tell, undefined, note); }
/** Asks for a lock; `answered` resolves with 'granted' or 'missed'. */
function ask(name, mode, ifAvailable, steal) {
  if (inbox < 0) {
    const fd = sys.lockOpen();
    if (fd < 0) throw new (require('internal/errors').ErrnoException)(fd, 'eventfd');
    loop.watchFd(inbox = fd, 1, woken, false);
  }
  const r = { id: ++lastId, name, mode, clientId: `node-${process.pid}-${state.threadId}`, settle: undefined, stolen: undefined, lost: false };
  requests.set(r.id, r);
  r.answered = new Promise((resolve) => { r.settle = resolve; });
  // (names go there as UTF-8, which has nothing for half a pair)
  const got = sys.lockAsk(r.id, name.isWellFormed() ? name : `\0${JSON.stringify(name)}`, mode === 'shared', ifAvailable ? 1 : steal ? 2 : 0);
  hear();
  if (got !== undefined) r.settle(got ? 'granted' : 'missed');
  return r;
}
function end(r) {
  requests.delete(r.id);
  sys.lockEnd(r.id);
  hear();
}

class Lock {
  #name; #mode;
  constructor(key, name, mode) { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); this.#name = name; this.#mode = mode; }
  get name() { if (!(#name in this)) throw new ERR_INVALID_THIS('Lock'); return this.#name; }
  get mode() { if (!(#mode in this)) throw new ERR_INVALID_THIS('Lock'); return this.#mode; }
}

/** The LockOptions dictionary; members are read in WebIDL's order. */
function toOptions(value) {
  if (value === undefined || value === null || typeof value === 'function') value = {};
  validateObject(value, 'options', 6);
  const ifAvailable = Boolean(value.ifAvailable);
  let { mode } = value;
  mode = mode === undefined ? 'exclusive' : `${mode}`;
  if (mode !== 'exclusive' && mode !== 'shared') throw new ERR_INVALID_ARG_VALUE('mode', mode, "must be 'exclusive' or 'shared'");
  const { signal } = value;
  const steal = Boolean(value.steal);
  validateAbortSignal(signal, 'options.signal');
  return { ifAvailable, mode, signal, steal };
}

class LockManager {
  constructor(key = undefined) { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); }
  async request(name, options, callback = undefined) {
    if (callback === undefined) { callback = options; options = undefined; }
    name = `${name}`;
    validateFunction(callback, 'callback');
    const { mode, ifAvailable, steal, signal } = toOptions(options);
    signal?.throwIfAborted();
    const unsupported = (why) => new DOMException(why, 'NotSupportedError');
    if (name[0] === '-') throw unsupported('Lock name may not start with hyphen');
    if (ifAvailable && steal) throw unsupported('ifAvailable and steal are mutually exclusive');
    if (mode !== 'exclusive' && steal) throw unsupported('mode: "shared" and steal are mutually exclusive');
    if (signal && (steal || ifAvailable)) throw unsupported('signal cannot be used with steal or ifAvailable');
    publish('start', { name, mode });
    let error;
    const r = ask(name, mode, ifAvailable, steal);
    let aborted;
    try {
      const op = await (signal ? Promise.race([r.answered, new Promise((_, reject) => { aborted = () => reject(signal.reason); signal.addEventListener('abort', aborted, { once: true }); })]) : r.answered);
      signal?.removeEventListener('abort', aborted);
      signal?.throwIfAborted();
      if (op === 'missed') { publish('miss', { name, mode }); return await callback(null); }
      publish('grant', { name, mode });
      return await new Promise((resolve, reject) => {
        r.stolen = () => reject(new DOMException('The operation was aborted', 'AbortError'));
        if (r.lost) r.stolen(); // before the grant had been noticed
        (async () => callback(new Lock(kCreate, name, mode)))().then(resolve, reject);
      });
    } catch (e) {
      error = e;
      throw e;
    } finally {
      end(r);
      publish('end', { name, mode, ifAvailable, steal, error });
    }
  }
  async query() {
    if (!(this instanceof LockManager)) throw new ERR_INVALID_THIS('LockManager');
    const held = [], pending = [], list = inbox < 0 ? [] : sys.lockList();
    // like Node, only this thread's own locks
    for (let i = 0; i < list.length; i += 2) { const { name, mode, clientId } = requests.get(list[i]); (list[i + 1] ? held : pending).push({ name, mode, clientId }); }
    return { held, pending };
  }
}
for (const [C, names] of [[Lock, ['name', 'mode']], [LockManager, ['request', 'query']]]) {
  for (const k of names) Object.defineProperty(C.prototype, k, kEnumerableProperty);
  Object.defineProperty(C.prototype, Symbol.toStringTag, { __proto__: null, value: C.name, writable: false, enumerable: false, configurable: true });
}

module.exports = { Lock, LockManager, locks: new LockManager(kCreate) };
