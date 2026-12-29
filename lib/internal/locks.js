'use strict';
// Web Locks (https://w3c.github.io/web-locks/). The main thread keeps the queues for all threads; a
// request from another thread travels to it over the control channels (sendLock in internal/worker).
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_VALUE, ERR_INVALID_THIS } } = require('internal/errors');
const { kEnumerableProperty } = require('internal/util');
const { validateAbortSignal, validateFunction, validateObject } = require('internal/validators');
const DOMException = require('internal/domexception');
const dc = require('diagnostics_channel');
const workers = require('internal/worker');

const kCreate = Symbol('kCreate');
const channels = Object.fromEntries(['start', 'grant', 'miss', 'end'].map((k) => [k, dc.channel(`locks.request.${k}`)]));
const publish = (event, message) => { if (channels[event].hasSubscribers) channels[event].publish(message); };

// ---- the queues, in the main thread. An entry: { thread, id, name, mode, clientId }

const held = new Map(), waiting = new Map(); // name -> entries
const answer = (entry, op, value) => workers.sendLock({ target: entry.thread, id: entry.id, op, value });
const grantable = (entry) => { const now = held.get(entry.name) ?? []; return now.length === 0 || (entry.mode === 'shared' && now[0].mode === 'shared'); };
const put = (map, entry, front) => { const l = map.get(entry.name); if (l === undefined) map.set(entry.name, [entry]); else if (front) l.unshift(entry); else l.push(entry); };
function drop(map, test) { for (const [name, list] of map) { const rest = list.filter((e) => !test(e)); if (rest.length === 0) map.delete(name); else map.set(name, rest); } }
function grant(name) {
  for (let list; (list = waiting.get(name)) !== undefined && grantable(list[0]);) {
    const entry = list.shift();
    if (list.length === 0) waiting.delete(name);
    put(held, entry);
    answer(entry, 'granted');
  }
}
/** What query() shows; like Node, only the asking thread's own locks. */
const describe = (map, thread) => [...map.values()].flat().filter((e) => e.thread === thread).map(({ name, mode, clientId }) => ({ name, mode, clientId }));
const manage = {
  request({ entry, ifAvailable, steal }) {
    if (steal) { for (const e of held.get(entry.name) ?? []) answer(e, 'stolen'); held.delete(entry.name); }
    if (steal || (!waiting.has(entry.name) && grantable(entry))) { put(waiting, entry, true); grant(entry.name); } else if (ifAvailable) answer(entry, 'missed');
    else { put(waiting, entry); answer(entry, 'queued'); }
  },
  /** The lock was released, or the request withdrawn. */
  end({ entry }) {
    const same = (e) => e.thread === entry.thread && e.id === entry.id;
    drop(held, same); drop(waiting, same);
    grant(entry.name);
  },
  query({ entry }) { answer(entry, 'state', { held: describe(held, entry.thread), pending: describe(waiting, entry.thread) }); },
  /** A thread ended, and with it the threads it had started. */
  gone() {
    const dead = (e) => !workers.isRunning(e.thread);
    drop(held, dead); drop(waiting, dead);
    for (const name of [...waiting.keys()]) grant(name);
  },
};

// ---- this thread's requests

const requests = new Map(); // id -> { settle, stolen, hold }
let lastId = 0;
function receive(message) {
  if (manage[message.op]) { manage[message.op](message); return; }
  const r = requests.get(message.id);
  if (r === undefined) return;
  clearInterval(r.hold);
  if (message.op === 'stolen') { r.lost = true; r.stolen?.(); } else if (message.op !== 'queued') r.settle(message);
}
const send = (op, entry, options) => workers.sendLock({ target: 0, op, entry, ...options });
/** Sends a request; `answered` resolves with the reply that settles it. Until the first reply the thread stays alive. */
function open(op, entry, options) {
  entry = { ...entry, thread: workers.state.threadId, id: ++lastId };
  const r = { entry, settle: undefined, stolen: undefined, hold: workers.state.isMainThread ? undefined : setInterval(() => {}, 0x7fffffff) };
  requests.set(entry.id, r);
  r.answered = new Promise((resolve) => { r.settle = resolve; });
  send(op, entry, options);
  return r;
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
    const r = open('request', { name, mode, clientId: `node-${process.pid}-${workers.state.threadId}` }, { ifAvailable, steal });
    let aborted;
    try {
      const { op } = await (signal ? Promise.race([r.answered, new Promise((_, reject) => { aborted = () => reject(signal.reason); signal.addEventListener('abort', aborted, { once: true }); })]) : r.answered);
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
      requests.delete(r.entry.id);
      clearInterval(r.hold);
      send('end', r.entry);
      publish('end', { name, mode, ifAvailable, steal, error });
    }
  }
  async query() {
    if (!(this instanceof LockManager)) throw new ERR_INVALID_THIS('LockManager');
    const r = open('query', {});
    const { value } = await r.answered;
    requests.delete(r.entry.id);
    return value;
  }
}
for (const [C, names] of [[Lock, ['name', 'mode']], [LockManager, ['request', 'query']]]) {
  for (const k of names) Object.defineProperty(C.prototype, k, kEnumerableProperty);
  Object.defineProperty(C.prototype, Symbol.toStringTag, { __proto__: null, value: C.name, writable: false, enumerable: false, configurable: true });
}

module.exports = { Lock, LockManager, locks: new LockManager(kCreate), receive };
