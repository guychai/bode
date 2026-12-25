'use strict';
// FileHandle's pull(), pullSync() and writer(), the file ends of node:stream/iter. They are only
// there with --experimental-stream-iter. `kit` holds what fs/promises keeps to itself.
const { codes: { ERR_INVALID_STATE, ERR_OPERATION_FAILED, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateAbortSignal, validateBoolean, validateInteger, validateObject } = require('internal/validators');
const { splitArgs, writerChunk, writerChunks, writerSignal, sizeOf, noop } = require('internal/streams/iter/common');
const { pull, pullSync } = require('internal/streams/iter/pull');

const defaultChunkSize = 128 * 1024;

module.exports = function install(FileHandle, { kFd, kClose, kLocked, later, readAsync, readBytes, writevImpl, closeSync }) {
  function checkFree(handle, fd = handle[kFd]) {
    if (handle[kFd] === -1 || handle[kFd] !== fd) throw new ERR_INVALID_STATE('The FileHandle is closed');
    if (handle[kClose]) throw new ERR_INVALID_STATE('The FileHandle is closing');
    if (handle[kLocked]) throw new ERR_INVALID_STATE('The FileHandle is locked');
  }
  /** The options the three have in common; -1 is "from where the file is" and "no limit". */
  function readOptions({ autoClose = false, start = -1, limit = -1, chunkSize = defaultChunkSize, signal }, withSignal) {
    validateBoolean(autoClose, 'options.autoClose');
    if (start !== -1) validateInteger(start, 'options.start', 0);
    if (limit !== -1) validateInteger(limit, 'options.limit', 1);
    validateInteger(chunkSize, 'options.chunkSize', 1);
    if (withSignal && signal !== undefined) validateAbortSignal(signal, 'options.signal');
    return { autoClose, start, limit, chunkSize, signal };
  }

  /** Reads chunk after chunk: next() gives the arguments of the next read, or null at the limit. */
  class Reader {
    constructor(fd, { start, limit, chunkSize }) { this.fd = fd; this.position = start; this.left = limit; this.size = chunkSize; }
    next() {
      if (this.left === 0) return null;
      this.buffer = Buffer.allocUnsafe(this.left > 0 ? Math.min(this.size, this.left) : this.size);
      return [this.fd, this.buffer, 0, this.buffer.length, this.position];
    }
    /** The batch for `n` bytes read, null at the end of the file. */
    take(n) {
      if (n === 0) return null;
      if (this.position >= 0) this.position += n;
      if (this.left > 0) this.left -= n;
      return [n < this.buffer.length ? this.buffer.subarray(0, n) : this.buffer];
    }
  }

  FileHandle.prototype.pull = function(...args) {
    checkFree(this);
    const { transforms, options } = splitArgs(args);
    const settings = readOptions(options ?? {}, true);
    const { signal, autoClose } = settings;
    const handle = this, fd = this[kFd];
    const source = {
      __proto__: null,
      async *[Symbol.asyncIterator]() {
        checkFree(handle, fd); // locked only while it is read, so that what is never read does no harm
        handle[kLocked] = true;
        try {
          const reader = new Reader(fd, settings);
          for (;;) {
            if (signal?.aborted) throw signal.reason;
            const read = reader.next();
            const batch = read && reader.take(await readAsync(...read));
            if (batch === null) return;
            yield batch;
          }
        } finally {
          handle[kLocked] = false;
          if (autoClose) await handle.close();
        }
      },
    };
    if (transforms.length === 0) return source;
    return options === undefined ? pull(source, ...transforms) : pull(source, ...transforms, options);
  };

  FileHandle.prototype.pullSync = function(...args) {
    checkFree(this);
    const { transforms, options } = splitArgs(args);
    const settings = readOptions(options ?? {}, false);
    const handle = this, fd = this[kFd];
    const source = {
      __proto__: null,
      *[Symbol.iterator]() {
        checkFree(handle, fd);
        handle[kLocked] = true;
        try {
          const reader = new Reader(fd, settings);
          for (;;) {
            const read = reader.next();
            const batch = read && reader.take(readBytes(...read)());
            if (batch === null) return;
            yield batch;
          }
        } finally {
          handle[kLocked] = false;
          if (settings.autoClose) closeSync(handle);
        }
      },
    };
    return transforms.length === 0 ? source : pullSync(source, ...transforms);
  };

  /** What is left of `chunks` after `n` bytes of them. */
  function rest(chunks, n) {
    let i = 0;
    while (i < chunks.length && n >= sizeOf(chunks[i])) n -= sizeOf(chunks[i++]);
    const left = chunks.slice(i);
    if (n > 0) left[0] = new Uint8Array(left[0].buffer, left[0].byteOffset + n, sizeOf(left[0]) - n);
    return left;
  }
  const total = (chunks) => chunks.reduce((n, chunk) => n + sizeOf(chunk), 0);

  FileHandle.prototype.writer = function(options = { __proto__: null }) {
    checkFree(this);
    validateObject(options, 'options');
    const settings = readOptions(options, false);
    const { autoClose, chunkSize } = settings;
    let { start: position, limit: left } = settings;
    const handle = this, fd = this[kFd];
    let written = 0;
    let state = 'open'; // then 'closing', 'closed' or 'failed'
    let error, ending = null, cleaning = false, released = false;
    const running = new Set(); // of the writes not settled yet: their reject functions
    let started = 0;           // writes that still use the file; more than running after a failure
    // Writes go one after the other, also because without a position each one starts where the last ended.
    let queue = Promise.resolve();
    handle[kLocked] = true;

    /** Steps that write all of `chunks`: each yields a thunk and takes the count it wrote. */
    function *steps(chunks, at) {
      let retries = 0;
      for (let size = total(chunks); size > 0;) {
        const n = (yield () => writevImpl(fd, chunks, at)) || 0;
        if (n > 0) retries = 0; else if (++retries > 5) throw new ERR_OPERATION_FAILED('write failed after retries');
        written += n;
        size -= n;
        if (at >= 0) at += n;
        if (size > 0) chunks = rest(chunks, n);
      }
    }
    async function writeAll(chunks, at, signal) {
      const work = steps(chunks, at);
      for (let step = work.next(); !step.done;) {
        const n = await later(step.value);
        signal?.throwIfAborted();
        step = work.next(n);
      }
    }
    const release = () => { released = true; handle[kLocked] = false; };
    function releaseFailed() {
      if (state !== 'failed' || started > 0 || released) return;
      release();
      if (autoClose) closeSync(handle);
    }
    function finish() {
      if (state !== 'closing' || started > 0 || cleaning) return;
      cleaning = true;
      release();
      const settle = (how) => (value) => {
        if (state === 'failed') return;
        state = 'closed';
        ending[how](value);
      };
      (autoClose ? handle.close() : Promise.resolve()).then(() => settle('resolve')(written), settle('reject'));
    }
    /** The result of a write that settles when it is done, or when the writer fails. */
    function track(operation) {
      const { promise, resolve, reject } = Promise.withResolvers();
      running.add(reject);
      started++;
      const settled = (settle) => (value) => {
        const active = running.delete(reject);
        started--;
        releaseFailed();
        if (active) settle(value);
        finish();
      };
      operation.then(settled(resolve), settled(reject));
      return promise;
    }
    /** Why nothing can be written, as a rejection; undefined if it can. */
    function refusal(signal) {
      if (state === 'failed') return Promise.reject(error);
      if (state !== 'open') return Promise.reject(new ERR_INVALID_STATE.TypeError(`The writer is ${state}`));
      return signal?.aborted ? Promise.reject(signal.reason) : undefined;
    }
    function write(name, chunks, signal) {
      const refused = refusal(signal);
      if (refused !== undefined) return refused;
      const size = total(chunks);
      if (left >= 0 && size > left) return Promise.reject(new ERR_OUT_OF_RANGE(name, `<= ${left} bytes`, size));
      if (left > 0) left -= size;
      const at = position;
      if (at >= 0) position += size;
      const operation = queue.then(() => {
        if (state === 'failed') throw error;
        signal?.throwIfAborted();
        return writeAll(chunks, at, signal);
      });
      queue = operation.then(noop, noop);
      return track(operation);
    }
    function writeNow(chunks) {
      if (state !== 'open' || started > 0) return false;
      const size = total(chunks);
      if (size > chunkSize) return false;
      if (size === 0) return true;
      if (left >= 0 && size > left) return false;
      const work = steps(chunks, position);
      let step = work.next();
      let n;
      // While nothing was written, the caller can still turn to write(). Later it must not.
      try { n = step.value(); } catch { return false; }
      for (step = work.next(n); !step.done; step = work.next(n)) n = step.value();
      if (position >= 0) position += size;
      if (left > 0) left -= size;
      return true;
    }

    return {
      __proto__: null,
      write(chunk, options) { chunk = writerChunk(chunk); return write('write', [chunk], writerSignal(options)); },
      writev(chunks, options) { chunks = writerChunks(chunks); return write('writev', chunks, writerSignal(options)); },
      writeSync(chunk) { return writeNow([writerChunk(chunk)]); },
      writevSync(chunks) { return writeNow(writerChunks(chunks)); },
      end(options) {
        const signal = writerSignal(options);
        if (state === 'closed') return Promise.resolve(written);
        if (state === 'closing') return ending.promise;
        const refused = refusal(signal);
        if (refused !== undefined) return refused;
        state = 'closing';
        ending = Promise.withResolvers();
        finish();
        return ending.promise;
      },
      endSync() {
        if (state === 'closed') return written;
        if (state !== 'open' || started > 0) return -1;
        state = 'closed';
        release();
        if (autoClose) closeSync(handle);
        return written;
      },
      fail(reason) {
        if (state === 'closed' || state === 'failed') return;
        state = 'failed';
        error = reason;
        ending?.reject(reason);
        for (const reject of running) reject(reason);
        running.clear();
        releaseFailed();
      },
      [Symbol.asyncDispose]() {
        if (state === 'closing') return ending.promise;
        this.fail();
        return Promise.resolve();
      },
      [Symbol.dispose]() { this.fail(); },
    };
  };
};
