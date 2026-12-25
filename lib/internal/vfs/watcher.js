'use strict';
// Watching a virtual file system means looking at it again every so often.
const EventEmitter = require('events');
const { basename, join } = require('path');
const { AbortError } = require('internal/errors');
const { createZeroStats } = require('internal/vfs/stats');
const quietly = (fn) => { try { return fn(); } catch { return null; } };

class VFSWatcher extends EventEmitter {
  #provider; #path; #options; #timer = null; #closed = false; #isDirectory; #seen; #stopListening;
  constructor(provider, path, options) {
    super();
    this.#provider = provider;
    this.#path = path;
    this.#options = options ?? {};
    const { interval = 100, persistent, signal } = this.#options;
    if (signal) {
      if (signal.aborted) { this.close(); return; }
      const onAbort = () => this.close();
      signal.addEventListener('abort', onAbort, { once: true });
      this.#stopListening = () => signal.removeEventListener('abort', onAbort);
    }
    this.#isDirectory = this.#stat(path)?.isDirectory() === true;
    this.#seen = this.#look();
    this.#timer = setInterval(() => this.#poll(), interval);
    if (persistent === false) this.#timer.unref();
  }
  #stat(path) { return quietly(() => this.#provider.statSync(path)); }
  /** What is there now: reported name -> stats. */
  #look() {
    const found = new Map();
    if (!this.#isDirectory) { found.set(basename(this.#path), this.#stat(this.#path)); return found; }
    const { recursive } = this.#options;
    const list = (dir, prefix) => {
      for (const e of quietly(() => this.#provider.readdirSync(dir, { withFileTypes: true })) ?? []) {
        const path = join(dir, e.name), name = join(prefix, e.name);
        if (recursive && e.isDirectory()) list(path, name); else found.set(name, this.#stat(path));
      }
    };
    list(this.#path, '');
    return found;
  }
  #poll() {
    const before = this.#seen, now = this.#seen = this.#look();
    const report = (type, name) => { if (!this.#closed) this.emit('change', type, this.#options.encoding === 'buffer' ? Buffer.from(name) : name); };
    for (const [name, stats] of now) {
      const old = before.get(name) ?? null;
      if ((old === null) !== (stats === null)) report('rename', name);
      else if (old !== null && (old.mtimeMs !== stats.mtimeMs || old.size !== stats.size)) report('change', name);
    }
    for (const name of before.keys()) if (!now.has(name)) report('rename', name);
  }
  close() {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#timer);
    this.#stopListening?.();
    this.emit('close');
  }
  ref() { this.#timer?.ref(); return this; }
  unref() { this.#timer?.unref(); return this; }
}

class VFSStatWatcher extends EventEmitter {
  #timer;
  constructor(provider, path, { interval = 5007, persistent, bigint = false } = {}) {
    super();
    const look = () => quietly(() => provider.statSync(path, { bigint })) ?? createZeroStats({ bigint });
    let last = look();
    this.#timer = setInterval(() => {
      const now = look(), old = last;
      if (!['mtimeMs', 'ctimeMs', 'size'].some((k) => now[k] !== old[k])) return;
      last = now;
      this.emit('change', now, old);
    }, interval);
    if (persistent === false) this.#timer.unref();
  }
  stop() {
    if (this.#timer === null) return;
    clearInterval(this.#timer);
    this.#timer = null;
    this.emit('stop');
  }
  ref() { this.#timer?.ref(); return this; }
  unref() { this.#timer?.unref(); return this; }
}

const kMaxPendingEvents = 1024;
/** The events of a watcher as an async iterator, for promises.watch(). */
function watchAsync(provider, path, options) {
  const { signal, ...rest } = options ?? {};
  const watcher = new VFSWatcher(provider, path, rest);
  const events = [], waiting = [];
  let error = null, closed = false;
  const done = () => ({ value: undefined, done: true });
  watcher.on('change', (eventType, filename) => {
    const event = { eventType, filename };
    if (waiting.length > 0) waiting.shift().resolve({ value: event, done: false });
    else if (events.length < kMaxPendingEvents) events.push(event);
  });
  watcher.on('close', () => { closed = true; for (const w of waiting.splice(0)) w.resolve(done()); });
  const onAbort = () => {
    const err = new AbortError(undefined, { cause: signal.reason });
    if (waiting.length > 0) waiting.shift().reject(err); else error = err;
    watcher.close();
  };
  if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
  return {
    [Symbol.asyncIterator]() { return this; },
    async next() {
      if (error !== null) { const err = error; error = null; throw err; }
      if (closed) return done();
      if (events.length > 0) return { value: events.shift(), done: false };
      return new Promise((resolve, reject) => { waiting.push({ resolve, reject }); });
    },
    async return() { watcher.close(); return done(); },
    async throw() { watcher.close(); return done(); },
  };
}
module.exports = { VFSWatcher, VFSStatWatcher, watchAsync };
