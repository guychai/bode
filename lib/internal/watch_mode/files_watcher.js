'use strict';
// Watches files and directories for --watch, and gathers changes that come close together into one
// 'changed' event. In "filter" mode only files that were asked for count. An *owner* is what depends
// on a file: a test file, in watch mode of the test runner.
const EventEmitter = require('events');
const path = require('path');
const { validateNumber, validateOneOf } = require('internal/validators');
const { kEmptyObject } = require('internal/util');
const { setTimeout, clearTimeout } = require('timers');

const isInside = (dir, file) => { dir = path.resolve(dir); return path.resolve(file).startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep); };

class FilesWatcher extends EventEmitter {
  #watchers = new Map(); // path -> { handle, recursive }
  #files = new Set();
  #owners = new Map(); // file -> owners
  #dependencies = new Map(); // owner -> files
  #changed = new Set(); // owners of what has changed since the last event
  #timer; #trigger; #debounce; #mode; #signal; #relays; #ipc = new WeakMap();
  constructor({ debounce = 200, mode = 'filter', signal } = kEmptyObject) {
    super({ __proto__: null, captureRejections: true });
    validateNumber(debounce, 'options.debounce', 0, 2 ** 31 - 1);
    validateOneOf(mode, 'options.mode', ['filter', 'all']);
    this.#debounce = debounce;
    this.#mode = mode;
    this.#signal = signal;
    this.#relays = !!process.send; // this process is a child with a channel itself
    if (signal) require('events').addAbortListener(signal, () => this.clear());
  }
  get watchedPaths() { return [...this.#watchers.keys()]; }
  #close(p) { const { handle } = this.#watchers.get(p); handle.removeAllListeners(); handle.close(); this.#watchers.delete(p); }
  #onChange(file, eventType) {
    if (this.#mode === 'filter' && !this.#files.has(file)) return;
    for (const owner of this.#owners.get(file) ?? []) this.#changed.add(owner);
    this.#trigger = file;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.emit('changed', { owners: this.#changed, eventType, trigger: this.#trigger });
      this.#changed.clear();
      this.#trigger = undefined;
    }, this.#debounce).unref();
  }
  /** `watchEntries`: the path is a directory, and changes are of the entry named with them. */
  watchPath(p, recursive = true, { allowMissing = false, watchEntries = recursive } = kEmptyObject) {
    if (this.#watchers.has(p)) return;
    for (const [other, w] of this.#watchers) if (w.recursive && isInside(other, p)) return;
    const handle = require('fs').watch(p, { recursive, signal: this.#signal, throwIfNoEntry: !allowMissing });
    handle.on('change', (eventType, name) => this.#onChange(watchEntries ? path.resolve(p, name ?? '') : p, eventType));
    this.#watchers.set(p, { handle, recursive });
    if (recursive) for (const other of [...this.#watchers.keys()]) if (other !== p && isInside(p, other)) this.#close(other);
  }
  /** Lets a file count. Its directory is watched: a watch on the file would end when it is replaced. */
  filterFile(file, owner, options = kEmptyObject) {
    if (!file) return;
    this.watchPath(path.dirname(file), false, { __proto__: null, ...options, watchEntries: true });
    this.#files.add(file);
    if (!owner) return;
    if (!this.#owners.has(file)) this.#owners.set(file, new Set());
    if (!this.#dependencies.has(owner)) this.#dependencies.set(owner, new Set());
    this.#owners.get(file).add(owner);
    this.#dependencies.get(owner).add(file);
  }
  unfilterFilesOwnedBy(owners) {
    for (const owner of owners) {
      for (const file of this.#dependencies.get(owner) ?? []) {
        this.#files.delete(file);
        const all = this.#owners.get(file);
        if (all?.delete(owner) && all.size === 0) this.#owners.delete(file);
      }
      this.#files.delete(owner);
      this.#owners.delete(owner);
      this.#dependencies.delete(owner);
    }
  }
  clearFileFilters() { this.#files.clear(); }
  /** Watches what the child says it loads: [paths] in 'watch:require', [URLs] in 'watch:import'. */
  watchChildProcessModules(child, key = null) {
    if (this.#relays) {
      const relay = { down: (message) => child.send(message), up: (message) => process.send(message) };
      this.#ipc.set(child, relay);
      process.on('message', relay.down);
      child.on('message', relay.up);
    }
    child.on('message', (message) => {
      try {
        if (Array.isArray(message['watch:require'])) for (const file of message['watch:require']) this.filterFile(file, key);
        if (Array.isArray(message['watch:import'])) for (const url of message['watch:import']) this.filterFile(require('internal/url').fileURLToPath(url), key);
      } catch { /* it cannot be watched */ }
    });
  }
  destroyIPC(child) {
    const relay = this.#ipc.get(child);
    if (relay === undefined) return;
    process.off('message', relay.down);
    child.off('message', relay.up);
  }
  clear() {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#trigger = undefined;
    for (const p of [...this.#watchers.keys()]) this.#close(p);
    for (const c of [this.#changed, this.#files, this.#owners, this.#dependencies]) c.clear();
  }
}
module.exports = { FilesWatcher };
