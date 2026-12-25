'use strict';
// fs.Utf8Stream: a writer for logs. Chunks are gathered into pieces of up to `maxWrite` and written one
// piece at a time, so a burst of small writes costs few system calls. The interface is SonicBoom's.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE, ERR_OPERATION_FAILED } } = require('internal/errors');
const { validateBoolean, validateFunction, validateObject, validateOneOf, validateString, validateUint32 } = require('internal/validators');
const { sleep } = require('internal/util');
const EventEmitter = require('events');
const path = require('path');

const RETRY_MS = 100, MAX_WRITE = 16 * 1024;
const kFlush = Symbol('kFlush');
const busy = (err) => err.code === 'EAGAIN' || err.code === 'EBUSY';
const cannotSync = new Set(['EBADF', 'EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'EROFS']);
const destroyedError = () => new ERR_INVALID_STATE('Utf8Stream is destroyed');

/** How the pending data is kept, by content mode. A piece grows until it is written. */
const text = {
  empty: '', encoding: ['utf8'],
  check(data) { validateString(data, 'data'); return data; },
  start: (data) => `${data}`, size: (piece) => piece.length, add: (piece, data) => piece + data, finish: (piece) => piece,
  /** Without the first `n` bytes, or as many of them as end on a character. */
  drop(rest, n) {
    if (Buffer.byteLength(rest) === n) return '';
    const bytes = Buffer.from(rest);
    while (n > 0 && (bytes[n] & 0xC0) === 0x80) n--;
    return rest.slice(bytes.subarray(0, n).toString().length);
  },
};
const bytes = {
  empty: Buffer.alloc(0), encoding: [],
  check(data) {
    if (!ArrayBuffer.isView(data)) throw new ERR_INVALID_ARG_TYPE('data', ['Buffer', 'TypedArray', 'DataView'], data);
    return Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  },
  start: (data) => ({ parts: [data], length: data.length }), size: (piece) => piece.length,
  add(piece, data) { piece.parts.push(data); piece.length += data.length; return piece; },
  finish: (piece) => (piece.parts.length === 1 ? piece.parts[0] : Buffer.concat(piece.parts, piece.length)),
  drop: (rest, n) => rest.subarray(n),
};

class Utf8Stream extends EventEmitter {
  #fs; #kind; #fd = -1; #file = null; #mode;
  #minLength; #maxLength; #maxWrite; #hwm; #periodicFlush; #sync; #fsync; #append; #mkdir; #retryEAGAIN; #maxWriteRetries;
  #pieces = []; // waiting to be written
  #current; // what is left of the piece being written
  #len = 0; // of everything waiting, the current piece included
  #opening = false; #reopening = false; #writing = false; #ending = false; #destroyed = false;
  #inFlight = false; #closeAfterWrite = false; #inWriteEvent = false; #drainScheduled = false; #flushing = false;
  #flushPending = 0; #flushRunning = 0; #retries = 0; #retryTimer = null; #flushTimer = undefined;

  constructor(options = { __proto__: null }) {
    validateObject(options, 'options');
    const { dest, fd = dest, minLength, maxLength, maxWrite, periodicFlush, sync, append = true, mkdir, retryEAGAIN, maxWriteRetries, fsync, contentMode = 'utf8', mode, fs = {} } = options;
    super();
    validateObject(fs, 'options.fs');
    this.#fs = { ...require('fs'), ...fs };
    for (const name of ['write', 'writeSync', 'fsync', 'fsyncSync', 'close', 'open', 'mkdir', 'mkdirSync']) validateFunction(this.#fs[name], `options.fs.${name}`);
    this.#minLength = minLength || 0;
    this.#hwm = Math.max(this.#minLength, 16387);
    this.#maxLength = maxLength || 0;
    this.#maxWrite = maxWrite || MAX_WRITE;
    this.#periodicFlush = periodicFlush || 0;
    this.#sync = sync || false;
    this.#fsync = fsync || false;
    this.#append = append || false;
    this.#mode = mode;
    this.#retryEAGAIN = retryEAGAIN || (() => true);
    this.#mkdir = mkdir || false;
    this.#maxWriteRetries = maxWriteRetries || 0;
    for (const [name, value] of Object.entries({ hwm: this.#hwm, minLength: this.#minLength, maxLength: this.#maxLength, maxWrite: this.#maxWrite, periodicFlush: this.#periodicFlush, maxWriteRetries: this.#maxWriteRetries })) validateUint32(value, `options.${name}`);
    for (const [name, value] of Object.entries({ sync: this.#sync, fsync: this.#fsync, append: this.#append, mkdir: this.#mkdir })) validateBoolean(value, `options.${name}`);
    validateFunction(this.#retryEAGAIN, 'options.retryEAGAIN');
    validateOneOf(contentMode, 'options.contentMode', ['buffer', 'utf8']);
    this.#kind = contentMode === 'buffer' ? bytes : text;
    this.#current = this.#kind.empty;
    const target = fd ?? dest;
    if (typeof target === 'number') { this.#fd = target; process.nextTick(() => this.emit('ready')); } else if (typeof target === 'string') this.#open(target);
    else throw new ERR_INVALID_ARG_TYPE('fd', ['number', 'string'], target);
    if (this.#minLength >= this.#maxWrite) throw new ERR_INVALID_ARG_VALUE.RangeError('minLength', this.#minLength, `should be smaller than maxWrite (${this.#maxWrite})`);
    this.on('newListener', (name) => { if (name === 'drain') this.#drainScheduled = false; });
    if (this.#periodicFlush !== 0) {
      this.#flushTimer = setInterval(() => { if (this.#flushPending === 0 && this.#flushRunning === 0) this.flush(); }, this.#periodicFlush);
      this.#flushTimer.unref();
    }
  }

  write(data) {
    if (this.#destroyed) throw destroyedError();
    data = this.#kind.check(data);
    const len = this.#len + data.length;
    if (this.#maxLength && len > this.#maxLength) { this.emit('drop', data); return this.#len < this.#hwm; }
    const last = this.#pieces.length - 1;
    if (last < 0 || this.#kind.size(this.#pieces[last]) + data.length > this.#maxWrite) this.#pieces.push(this.#kind.start(data));
    else this.#pieces[last] = this.#kind.add(this.#pieces[last], data);
    this.#len = len;
    if (!this.#writing && len >= this.#minLength) this.#writeNext();
    return this.#len < this.#hwm;
  }
  flush(cb = () => {}) {
    validateFunction(cb, 'cb');
    if (this.#destroyed) { cb(destroyedError()); return; }
    if (this.#minLength <= 0 && !this.#writing && this.#len === 0) { cb(); return; }
    this.#onFlushed(cb);
    if (!this.#writing) this.#writeNext();
  }
  /** Writes everything now. A write already handed to the system is left to finish by itself. */
  flushSync() {
    if (this.#destroyed) throw destroyedError();
    if (this.#fd < 0) throw new ERR_INVALID_STATE('Invalid file descriptor');
    const active = this.#writing && !this.#opening;
    const retrying = active && this.#retryTimer !== null;
    if (retrying) { clearTimeout(this.#retryTimer); this.#retryTimer = null; }
    try {
      if (!active || retrying || this.#inWriteEvent) this.#writeSync(this.#current, (rest) => { this.#current = rest; });
      while (this.#pieces.length > 0) {
        const piece = this.#kind.finish(this.#pieces.shift());
        this.#writeSync(piece, (rest) => { if (rest.length > 0) this.#pieces.unshift(this.#kind.start(rest)); });
      }
    } finally { if (retrying) this.#afterRetry(); }
    if (this.#kind === text) { try { this.#fs.fsyncSync(this.#fd); } catch { /* not every descriptor can be synced */ } }
  }
  reopen(file) {
    if (this.#destroyed) throw destroyedError();
    if (this.#opening) { this.once('ready', () => { if (!this.#destroyed) this.reopen(file); }); return; }
    if (this.#ending) return;
    if (!this.#file) throw new ERR_OPERATION_FAILED('Unable to reopen a file descriptor, you must pass a file to SonicBoom');
    if (file) this.#file = file;
    this.#reopening = true;
    if (this.#writing) return;
    const old = this.#fd;
    this.once('ready', () => { if (old !== this.#fd) this.#fs.close(old, (err) => { if (err) this.emit('error', err); }); });
    this.#open(this.#file);
  }
  end() {
    if (this.#destroyed) throw destroyedError();
    if (this.#opening) { this.once('ready', () => { if (!this.#destroyed) this.end(); }); return; }
    if (this.#ending) return;
    this.#ending = true;
    if (this.#writing) return;
    if (this.#len > 0 && this.#fd >= 0) this.#writeNext(); else this.#finishEnding();
  }
  destroy() {
    if (this.#destroyed) return;
    const opening = this.#opening;
    this.#close();
    if (opening && this.#flushPending > 0) this.emit('error', destroyedError());
  }
  get mode() { return this.#mode; }
  get file() { return this.#file; }
  get fd() { return this.#fd; }
  get minLength() { return this.#minLength; }
  get maxLength() { return this.#maxLength; }
  get writing() { return this.#writing; }
  get sync() { return this.#sync; }
  get fsync() { return this.#fsync; }
  get append() { return this.#append; }
  get periodicFlush() { return this.#periodicFlush; }
  get contentMode() { return this.#kind === bytes ? 'buffer' : 'utf8'; }
  get mkdir() { return this.#mkdir; }
  [Symbol.dispose]() { this.destroy(); }

  // ---- writing

  #writeNext() {
    this.#writing = true;
    if (this.#current.length === 0) this.#current = this.#pieces.length > 0 ? this.#kind.finish(this.#pieces.shift()) : this.#kind.empty;
    if (!this.#sync) { this.#send(); return; }
    let n;
    try { n = this.#sendSync(this.#current); } catch (err) { this.#written(err); return; }
    this.#written(null, n);
  }
  #sendSync(data) { return this.#fs.writeSync(this.#fd, data, ...this.#kind.encoding); }
  #send() {
    this.#inFlight = true;
    const done = (err, n) => {
      this.#inFlight = false;
      try { this.#written(err, n); } finally { if (this.#closeAfterWrite && !this.#inFlight) { this.#closeAfterWrite = false; this.#closeFd(); } }
    };
    try { this.#fs.write(this.#fd, this.#current, ...this.#kind.encoding, done); } catch (err) { this.#inFlight = false; throw err; }
  }
  /** Whether to try again after an error; counts the tries. */
  #retry(err, left) {
    if (!busy(err)) return false;
    this.#retries++;
    return !(this.#maxWriteRetries > 0 && this.#retries > this.#maxWriteRetries) && this.#retryEAGAIN(err, left, this.#len - left);
  }
  #consume(rest, n) {
    const left = this.#kind.drop(rest, n);
    this.#len = Math.max(this.#len - (rest.length - left.length), 0);
    return left;
  }
  /** Writes `data` in full; `keep` gets what is left when that fails. */
  #writeSync(data, keep) {
    try {
      while (data.length > 0) {
        try { const n = this.#sendSync(data); this.#retries = 0; data = this.#consume(data, n); } catch (err) {
          if (!this.#retry(err, data.length)) throw err;
          sleep(RETRY_MS);
        }
      }
    } finally { keep(data); }
  }
  #written(err, n) {
    if (err) {
      if (!this.#retry(err, this.#current.length)) { this.#writing = false; this.emit('error', err); } else if (this.#sync) { sleep(RETRY_MS); this.#written(null, 0); } else this.#retryTimer = setTimeout(() => { this.#retryTimer = null; this.#send(); }, RETRY_MS);
      return;
    }
    if (n > 0) this.#retries = 0;
    this.#current = this.#consume(this.#current, n);
    this.#inWriteEvent = true;
    try { this.emit('write', n); } finally { this.#inWriteEvent = false; }
    if (this.#current.length > 0) {
      if (!this.#sync) { this.#send(); return; }
      try { do this.#current = this.#consume(this.#current, this.#sendSync(this.#current)); while (this.#current.length > 0); } catch (e) { this.#written(e); return; }
    }
    if (this.#destroyed) {
      this.#writing = false;
      if (this.#flushPending > 0) { if (this.#len === 0) this.#scheduleDrain(); else this.emit('error', destroyedError()); }
      return;
    }
    if (this.#fsync) this.#fs.fsyncSync(this.#fd);
    if (this.#reopening) { this.#writing = this.#reopening = false; this.reopen(); } else if (this.#len > 0 && (this.#len > this.#minLength || this.#flushPending || this.#ending)) this.#writeNext();
    else { this.#writing = false; if (this.#ending) this.#finishEnding(); else this.#scheduleDrain(); }
  }
  /** flushSync() took over from a write waiting to be tried again; go on as if that write had ended. */
  #afterRetry() {
    this.#writing = false;
    process.nextTick(() => {
      if (this.#destroyed || this.#writing) return;
      if (this.#reopening) { this.#reopening = false; this.reopen(); } else if (this.#ending) this.#finishEnding();
      else if (this.#len > 0 && (this.#len > this.#minLength || this.#flushPending)) this.#writeNext();
      else this.#emitDrain();
    });
  }

  // ---- events

  #scheduleDrain() {
    if (!this.#sync) { this.#emitDrain(); return; }
    if (this.#drainScheduled) return;
    this.#drainScheduled = true;
    process.nextTick(() => this.#emitDrain());
  }
  #emitDrain() {
    this.#drainScheduled = false;
    if (this.#writing) return;
    this.#emitFlush();
    if (!this.#writing && !this.#destroyed && this.listenerCount('drain') > 0) this.emit('drain');
  }
  #emitFlush() {
    if (this.#flushing) return;
    this.#flushing = true;
    try { this.emit(kFlush); } finally { this.#flushing = false; }
  }
  /** Calls `cb` once all is written and synced, or with the error that prevents it. */
  #onFlushed(cb) {
    this.#flushPending++;
    let waiting = true, called = false, running = false;
    const stopWaiting = () => {
      if (!waiting) return false;
      waiting = false;
      this.#flushPending--;
      this.off(kFlush, onDrain);
      this.off('error', onError);
      return true;
    };
    const done = (err, finish = true) => {
      if (called) return;
      called = true;
      if (running) this.#flushRunning--;
      try { cb(err); } finally { if (finish) this.#finishEnding(); }
    };
    const onError = (err) => { if (stopWaiting()) done(err, false); };
    const onDrain = () => {
      if (!stopWaiting()) return;
      this.#flushRunning++;
      running = true;
      if (this.#fsync || this.#destroyed) { done(); return; }
      try { this.#fs.fsync(this.#fd, (err) => { if (cannotSync.has(err?.code)) done(); else done(err); }); } catch (err) { done(err); }
    };
    this.once(kFlush, onDrain);
    this.once('error', onError);
  }

  // ---- opening and closing

  #open(file) {
    this.#opening = this.#writing = true;
    this.#drainScheduled = false;
    const opened = (err, fd) => {
      const reopening = this.#reopening;
      this.#reopening = this.#writing = this.#opening = false;
      if (err) {
        if (this.#sync) process.nextTick(() => { if (this.listenerCount('error') > 0) this.emit('error', err); }); else this.emit('error', err);
        return;
      }
      this.#fd = fd;
      this.#file = file;
      if (this.#sync) process.nextTick(() => this.emit('ready')); else this.emit('ready');
      if (this.#destroyed || this.#writing) return;
      if (this.#len > this.#minLength || this.#flushPending) this.#writeNext(); else if (reopening) process.nextTick(() => this.#emitDrain());
    };
    const flags = this.#append ? 'a' : 'w', dir = path.dirname(file), recursive = { recursive: true };
    if (this.#sync) {
      let fd;
      try {
        if (this.#mkdir) this.#fs.mkdirSync(dir, recursive);
        fd = this.#fs.openSync(file, flags, this.#mode);
      } catch (err) { opened(err); throw err; }
      opened(null, fd);
    } else if (this.#mkdir) this.#fs.mkdir(dir, recursive, (err) => { if (err) opened(err); else this.#fs.open(file, flags, this.#mode, opened); });
    else this.#fs.open(file, flags, this.#mode, opened);
  }
  #finishEnding() {
    if (!this.#ending || this.#writing || this.#destroyed) return;
    if (this.#len > 0) { this.#writeNext(); return; }
    if (this.#flushPending > 0) this.#emitFlush();
    if (this.#flushPending === 0 && this.#flushRunning === 0 && !this.#writing && this.#len === 0) this.#close();
  }
  #close() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    if (this.#fd === -1) { this.once('ready', () => { this.#destroyed = false; this.#close(); }); return; }
    clearInterval(this.#flushTimer);
    this.#pieces = [];
    if (this.#inFlight) this.#closeAfterWrite = true; else this.#closeFd();
  }
  #closeFd() {
    const done = (err) => {
      if (err) { this.emit('error', err); return; }
      if (this.#ending && !this.#writing && this.#len === 0) this.emit('finish');
      this.emit('close');
    };
    // standard output and standard error stay open
    try { this.#fs.fsync(this.#fd, () => { if (this.#fd === 1 || this.#fd === 2) done(); else this.#fs.close(this.#fd, done); }); } catch { /* a descriptor that cannot be synced here is not ours to close */ }
  }
}
module.exports = Utf8Stream;
