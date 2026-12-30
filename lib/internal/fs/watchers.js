'use strict';
// fs.watch() on inotify, recursive watching on top of it, and fs.watchFile() by polling.
const EventEmitter = require('events');
const path = require('path');
const loop = require('internal/loop');
const timers = require('internal/timers');
const { AsyncWrap, kOwner, defaultTriggerAsyncIdScope } = require('internal/async_hooks');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_FS_WATCH_QUEUE_OVERFLOW }, AbortError, uvException, hideStackFrames } = require('internal/errors');
const { validateAbortSignal, validateBoolean, validateInteger, validateObject, validateOneOf, validateUint32 } = require('internal/validators');
const { getValidatedPath, makeStats } = require('internal/fs_utils');
const permission = require('internal/process/permission');

const ENOENT = -2, ENOSPC = -28;
// attribute and content changes; create, delete, move of entries and of the thing itself
const IN_ATTRIB = 4, IN_MODIFY = 2, IN_ISDIR = 0x40000000, IN_IGNORED = 0x8000;
const MASK = 0x2 | 0x4 | 0x40 | 0x80 | 0x100 | 0x200 | 0x400 | 0x800;

let inotify = -1;
const watches = new Map(); // watch descriptor -> { base, handles: Set<FSEvent> }
const buffer = new Uint8Array(65536);

function readEvents() {
  for (;;) {
    const n = sys.read(inotify, buffer, 0, buffer.length, -1);
    if (n <= 0) return;
    const view = new DataView(buffer.buffer.slice(0, n));
    for (let at = 0; at < n;) {
      const wd = view.getInt32(at, true), mask = view.getUint32(at + 4, true), len = view.getUint32(at + 12, true);
      const raw = Buffer.from(view.buffer, at + 16, len);
      at += 16 + len;
      const watch = watches.get(wd);
      if (watch === undefined || mask & IN_IGNORED) continue;
      const name = len > 0 ? raw.subarray(0, raw.indexOf(0) === -1 ? len : raw.indexOf(0)) : watch.base;
      // both can be set in one event
      const types = [];
      if (mask & (IN_ATTRIB | IN_MODIFY)) types.push('change');
      if (mask & ~(IN_ATTRIB | IN_MODIFY | IN_ISDIR)) types.push('rename');
      for (const handle of [...watch.handles]) for (const type of types) if (!handle.closed) handle.event(type, name);
    }
  }
}

/** The handle of one watched path. */
class FSEvent {
  initialized = false; closed = false; onchange = null;
  #wd; #refed = true; #counted = false; #encoding;
  constructor() { Object.defineProperty(this, 'wrap', { __proto__: null, value: new AsyncWrap('FSEVENTWRAP', this), enumerable: false }); }
  getAsyncId() { return this.wrap.id; }
  /** Returns 0 or an errno. */
  start(file, persistent, recursive, encoding) {
    permission.check('fs.read', file);
    if (inotify < 0) {
      inotify = sys.inotify();
      if (inotify < 0) return inotify;
      loop.watchFd(inotify, 1, readEvents, false);
    }
    const wd = sys.inotify(inotify, file, MASK);
    if (wd < 0) return wd;
    let watch = watches.get(wd);
    if (watch === undefined) watches.set(wd, watch = { base: Buffer.from(path.basename(typeof file === 'string' ? file : Buffer.from(file).toString())), handles: new Set() });
    watch.handles.add(this);
    this.#wd = wd;
    Object.defineProperty(this, 'path', { __proto__: null, value: typeof file === 'string' ? file : Buffer.from(file).toString(), configurable: true });
    this.#encoding = encoding;
    this.#refed = persistent !== false;
    this.initialized = true;
    loop.handles.add(this);
    this.#count();
    return 0;
  }
  event(type, name) {
    const text = this.#encoding === 'buffer' ? Buffer.from(name) : name.toString(this.#encoding || 'utf8');
    loop.makeCallbackIn(this.wrap, this.onchange, this, 0, type, text);
  }
  #count() { const on = this.#refed && this.initialized && !this.closed; if (on !== this.#counted) { this.#counted = on; loop.addActive(on ? 1 : -1); } }
  ref() { this.#refed = true; this.#count(); }
  unref() { this.#refed = false; this.#count(); }
  hasRef() { return this.#refed && !this.closed; }
  close() {
    if (this.closed) return;
    this.closed = true;
    loop.handles.delete(this);
    this.#count();
    if (this.initialized) {
      const watch = watches.get(this.#wd);
      watch.handles.delete(this);
      if (watch.handles.size === 0) { watches.delete(this.#wd); sys.inotify(inotify, this.#wd); }
      if (watches.size === 0) { loop.unwatchFd(inotify); sys.close(inotify); inotify = -1; }
    }
    this.wrap.destroy();
  }
}

hideStackFrames(watchError);
function watchError(errno, file) {
  const err = uvException(errno, 'watch', typeof file === 'string' ? file : file?.toString());
  if (errno === ENOSPC) err.message = err.message.replace('no space left on device', 'System limit for number of file watchers reached');
  // (the order in which Node sets the keys)
  const { code, path: at } = err;
  delete err.code;
  delete err.path;
  return Object.assign(err, { code, path: at, filename: file });
}

// ---- options.ignore

function validateIgnoreElement(value, name) {
  if (typeof value === 'string') { if (value.length === 0) throw new ERR_INVALID_ARG_VALUE(name, value, 'must be a non-empty string'); return; }
  if (sys.kindOf(Object(value)) === 'RegExp' || typeof value === 'function') return;
  throw new ERR_INVALID_ARG_TYPE(name, ['string', 'RegExp', 'Function'], value);
}
function validateIgnore(value, name) {
  if (value == null) return;
  if (Array.isArray(value)) value.forEach((v, i) => validateIgnoreElement(v, `${name}[${i}]`));
  else validateIgnoreElement(value, name);
}
/** A function telling whether a path (relative to the root) is to be ignored, or null. */
function ignoreMatcher(ignore) {
  if (ignore == null) return null;
  const { matchGlobPattern } = require('internal/glob');
  const tests = (Array.isArray(ignore) ? ignore : [ignore]).map((m) => {
    if (typeof m === 'function') return m;
    if (typeof m !== 'string') return (file) => m.exec(file) !== null;
    // a pattern without a slash is matched against the last part of the path
    return m.includes('/') ? (file) => matchGlobPattern(file, m, false) : (file) => matchGlobPattern(path.basename(file), m, false);
  });
  return (file) => tests.some((t) => t(file));
}

// ---- FSWatcher

class FSWatcher extends EventEmitter {
  #ignore = null;
  constructor() {
    super();
    this._handle = new FSEvent();
    this._handle[kOwner] = this;
    this._handle.onchange = (status, type, filename) => { if (filename == null || !this.#ignore?.(filename)) this.emit('change', type, filename); };
  }
  _begin(filename, options) {
    if (this._handle === null || this._handle.initialized) return;
    filename = getValidatedPath(filename, 'filename');
    validateIgnore(options.ignore, 'options.ignore');
    this.#ignore = ignoreMatcher(options.ignore);
    const err = this._handle.start(filename, options.persistent, options.recursive, options.encoding);
    if (err === 0 || (err === ENOENT && options.throwIfNoEntry === false)) return;
    throw watchError(err, filename);
  }
  start() {}
  close() {
    if (this._handle === null || !this._handle.initialized) return;
    this._handle.close();
    this._handle = null;
    process.nextTick(() => this.emit('close'));
  }
  ref() { this._handle?.ref(); return this; }
  unref() { this._handle?.unref(); return this; }
}

/** Watches a tree with one watcher for each directory and symbolic link in it. */
class RecursiveWatcher extends EventEmitter {
  #options; #ignore; #root; #closed = false;
  #entries = new Set(); // everything below the root that was there or has been reported
  #watchers = new Map();
  #links = new Set();
  constructor(options) {
    super();
    const { persistent, recursive, signal, encoding, ignore } = options;
    let { throwIfNoEntry } = options;
    if (recursive != null) validateBoolean(recursive, 'options.recursive');
    if (persistent != null) validateBoolean(persistent, 'options.persistent');
    if (signal != null) validateAbortSignal(signal, 'options.signal');
    if (throwIfNoEntry != null) validateBoolean(throwIfNoEntry, 'options.throwIfNoEntry'); else throwIfNoEntry = true;
    if (encoding != null && typeof encoding !== 'string') throw new ERR_INVALID_ARG_VALUE('options.encoding', encoding);
    validateIgnore(ignore, 'options.ignore');
    this.#ignore = ignoreMatcher(ignore);
    this.#options = { persistent, signal, throwIfNoEntry };
  }
  _begin(filename) {
    const fs = require('fs');
    this.#root = filename = path.resolve(getValidatedPath(filename));
    try {
      if (fs.statSync(filename).isDirectory()) this.#scan(filename, true); else this.#watchFile(filename);
    } catch (err) {
      if (!this.#options.throwIfNoEntry && err.code === 'ENOENT') return;
      err.filename = filename;
      this.close();
      throw err;
    }
  }
  #report(type, file) { this.emit('change', type, path.relative(this.#root, file)); }
  #ignored(file) { return this.#ignore?.(path.relative(this.#root, file)); }
  #drop(file) { this.#watchers.get(file)?.close(); this.#watchers.delete(file); this.#entries.delete(file); this.#links.delete(file); }
  #forget(file) {
    this.#drop(file);
    for (const e of [...this.#entries]) if (e.startsWith(file + path.sep)) this.#drop(e);
  }
  /** False when the path is gone already. */
  #watch(file, onChange) {
    if (this.#closed) return false;
    if (this.#watchers.has(file)) return true;
    try { this.#watchers.set(file, require('fs').watch(file, { persistent: this.#options.persistent }, onChange)); } catch (err) {
      if (err.code === 'ENOENT' && (file !== this.#root || !this.#options.throwIfNoEntry)) return false;
      throw err;
    }
    return true;
  }
  /** Watches a directory and adds the entries not known yet, reporting them unless this is the first scan. */
  #scan(folder, initial) {
    if (!this.#watch(folder, (type, name) => this.#onFolder(folder, name))) { this.#forget(folder); return; }
    let entries;
    try { entries = require('fs').readdirSync(folder, { withFileTypes: true }); } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') { this.emit('error', err); return; }
      if (folder === this.#root && initial && (err.code !== 'ENOENT' || this.#options.throwIfNoEntry)) throw err;
      if (!initial && !this.#closed) this.#report('rename', folder);
      this.#forget(folder);
      return;
    }
    for (const entry of entries) {
      if (this.#closed) return;
      const file = path.join(folder, entry.name);
      if (!this.#entries.has(file) && !this.#ignored(file)) this.#add(file, entry, initial);
    }
  }
  #add(file, entry, initial) {
    this.#entries.add(file);
    if (!initial) this.#report('rename', file);
    if (entry.isSymbolicLink()) {
      // the target is watched, so that changes behind the link show as a 'rename' of the link
      this.#links.add(file);
      if (!this.#watch(file, () => this.#report('rename', file))) this.#forget(file);
    } else if (entry.isDirectory()) this.#scan(file, initial);
  }
  #onFolder(folder, name) {
    if (this.#closed) return;
    const { lstatSync, statSync } = require('fs');
    const gone = () => statSync(folder, { throwIfNoEntry: false }) === undefined;
    const vanish = () => { this.#report('rename', folder); this.#forget(folder); };
    if (name == null) { if (gone()) vanish(); else this.#scan(folder, false); return; }
    const file = path.join(folder, name);
    if (this.#entries.has(file)) { this.#onEntry(file); return; }
    if (this.#ignored(file)) return;
    const entry = lstatSync(file, { throwIfNoEntry: false });
    if (entry !== undefined) this.#add(file, entry, false);
    else if (folder === this.#root && gone()) vanish();
  }
  /** Something happened to a known entry: what, its present state tells. */
  #onEntry(file) {
    const st = require('fs').statSync(file, { throwIfNoEntry: false });
    if (st === undefined) { this.#report('rename', file); this.#forget(file); }
    else if (this.#links.has(file)) this.#report('rename', file);
    else if (st.isDirectory()) this.#scan(file, false);
    else this.#report('change', file);
  }
  #watchFile(file) {
    this.#entries.add(file);
    const watching = this.#watch(file, () => {
      if (this.#closed) return;
      if (require('fs').statSync(file, { throwIfNoEntry: false }) === undefined) { this.#report('rename', file); this.#forget(file); } else this.emit('change', 'change', path.basename(file));
    });
    if (!watching) this.#forget(file);
  }
  close() {
    if (this.#closed) return;
    this.#closed = true;
    for (const w of this.#watchers.values()) w.close();
    this.#watchers.clear(); this.#entries.clear(); this.#links.clear();
    this.emit('close');
  }
  ref() { for (const w of this.#watchers.values()) w.ref(); }
  unref() { for (const w of this.#watchers.values()) w.unref(); }
  [Symbol.asyncIterator]() {
    const { signal } = this.#options;
    const next = (resolve, reject) => {
      const onAbort = () => { this.close(); reject(new AbortError(undefined, { cause: signal.reason })); };
      if (signal?.aborted) { onAbort(); return; }
      signal?.addEventListener('abort', onAbort, { __proto__: null, once: true });
      this.once('change', (eventType, filename) => { signal?.removeEventListener('abort', onAbort); resolve({ __proto__: null, value: { eventType, filename } }); });
    };
    return {
      next: () => (this.#closed ? { __proto__: null, done: true } : new Promise(next)),
      return: () => { this.close(); return { __proto__: null, done: true }; },
      [Symbol.asyncIterator]() { return this; },
    };
  }
}

/** fs.watch() */
function watch(filename, options, listener) {
  options = { ...options };
  options.persistent ??= true; options.recursive ??= false; options.throwIfNoEntry ??= true;
  filename = getValidatedPath(filename);
  const watcher = options.recursive ? new RecursiveWatcher(options) : new FSWatcher();
  watcher._begin(filename, options);
  if (listener) watcher.addListener('change', listener);
  const { signal } = options;
  if (signal) {
    const stop = () => watcher.close();
    if (signal.aborted) process.nextTick(stop);
    else { signal.addEventListener('abort', stop, { __proto__: null }); watcher.once('close', () => signal.removeEventListener('abort', stop)); }
  }
  return watcher;
}

/** fsPromises.watch() */
async function* watchAsync(filename, options = {}) {
  const file = getValidatedPath(filename);
  validateObject(options, 'options');
  const { persistent = true, recursive = false, encoding = 'utf8', maxQueue = 2048, overflow = 'ignore', signal, ignore } = options;
  validateBoolean(persistent, 'options.persistent');
  validateBoolean(recursive, 'options.recursive');
  validateInteger(maxQueue, 'options.maxQueue');
  validateOneOf(overflow, 'options.overflow', ['ignore', 'error']);
  validateAbortSignal(signal, 'options.signal');
  validateIgnore(ignore, 'options.ignore');
  if (encoding && !Buffer.isEncoding(encoding)) throw new ERR_INVALID_ARG_VALUE('encoding', encoding, 'is invalid encoding');
  if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason });
  if (recursive) { yield* new (class extends RecursiveWatcher { constructor() { super(options); this._begin(file); } })(); return; }

  const handle = new FSEvent(), ignored = ignoreMatcher(ignore), queue = [];
  let { promise, resolve } = Promise.withResolvers();
  const cancel = () => { handle.close(); resolve(); };
  try {
    signal?.addEventListener('abort', cancel, { __proto__: null, once: true });
    handle.onchange = (status, eventType, name) => {
      if (name != null && ignored?.(name)) return;
      if (queue.length < maxQueue) queue.push({ __proto__: null, eventType, filename: name });
      else if (overflow === 'error') { queue.length = 0; queue.push(new ERR_FS_WATCH_QUEUE_OVERFLOW(maxQueue)); } else { process.emitWarning('fs.watch maxQueue exceeded'); return; }
      resolve();
    };
    const err = handle.start(file, persistent, recursive, encoding);
    if (err) throw watchError(err, filename);
    while (!signal?.aborted) {
      await promise;
      while (queue.length > 0) { const item = queue.shift(); if (item instanceof Error) throw item; yield item; }
      ({ promise, resolve } = Promise.withResolvers());
    }
    throw new AbortError(undefined, { cause: signal.reason });
  } finally {
    handle.close();
    signal?.removeEventListener('abort', cancel);
  }
}

// ---- fs.watchFile()

const kFields = ['dev', 'ino', 'mode', 'nlink', 'uid', 'gid', 'rdev', 'size', 'blksize', 'blocks', 'mtimeMs', 'ctimeMs', 'birthtimeMs'];
/** Polls stat(), as uv_fs_poll does; `onchange(status, current, previous)`. */
class StatPoll {
  onchange = null;
  #timer; #last; #file; #bigint; #refed = true;
  constructor(bigint) { this.#bigint = bigint; Object.defineProperty(this, 'wrap', { __proto__: null, value: new AsyncWrap('STATWATCHER', this), enumerable: false }); }
  getAsyncId() { return this.wrap.id; }
  start(file, interval) {
    permission.check('fs.read', file);
    this.#file = file;
    Object.defineProperty(this, 'path', { __proto__: null, value: typeof file === 'string' ? file : Buffer.from(file).toString(), configurable: true });
    loop.handles.add(this);
    this.#timer = timers.internalInterval(() => this.#look(), interval, this.#refed);
    // the first look happens in the loop, and only tells when there is nothing to see
    loop.queuePending(() => { if (this.#timer !== undefined) this.#look(); });
    return 0;
  }
  #look() {
    const r = sys.stat(0, this.#file), status = typeof r === 'number' ? r : 0;
    const now = makeStats(status < 0 ? new Array(18).fill(0) : r, this.#bigint), last = this.#last;
    this.#last = now;
    if (last === undefined ? status < 0 : kFields.some((k) => now[k] !== last[k])) loop.makeCallbackIn(this.wrap, this.onchange, this, status, now, last ?? now);
  }
  ref() { this.#refed = true; this.#timer?.ref(); }
  unref() { this.#refed = false; this.#timer?.unref(); }
  hasRef() { return this.#refed; }
  close() { if (this.#timer === undefined) return; loop.handles.delete(this); clearInterval(this.#timer); this.#timer = undefined; this.wrap.destroy(); }
}

class StatWatcher extends EventEmitter {
  #refs = 1; #maxRefs = 1; #bigint;
  constructor(bigint) { super(); this._handle = null; this.#bigint = bigint; }
  start() {}
  _begin(filename, persistent, interval) {
    if (this._handle !== null) return;
    this._handle = new StatPoll(this.#bigint);
    this._handle[kOwner] = this;
    this._handle.onchange = (status, now, before) => this.emit('change', now, before);
    if (!persistent) this.unref();
    filename = getValidatedPath(filename, 'filename');
    validateUint32(interval, 'interval');
    this._handle.start(filename, interval + 0);
  }
  stop() {
    if (this._handle === null) return;
    defaultTriggerAsyncIdScope(this._handle.getAsyncId(), process.nextTick, () => this.emit('stop'));
    this._handle.close();
    this._handle = null;
  }
  /** One reference for each listener of fs.watchFile(). */
  _addRef() { this.#refs++; this.#maxRefs++; }
  _dropRef() { this.#maxRefs--; this.unref(); }
  _dropRefs() { this.#maxRefs = this.#refs = 0; this._handle?.unref(); }
  ref() { if (this.#refs === this.#maxRefs) return this; if (this._handle && this.#refs++ === 0) this._handle.ref(); return this; }
  unref() { if (this.#refs === 0) return this; if (this._handle && --this.#refs === 0) this._handle.unref(); return this; }
}

module.exports = { FSEvent, FSWatcher, StatWatcher, watch, watchAsync };
