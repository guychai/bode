'use strict';
const { codes: { ERR_FEATURE_UNAVAILABLE_ON_PLATFORM, ERR_INCOMPATIBLE_OPTION_PAIR, ERR_INVALID_ARG_TYPE, ERR_INVALID_THIS, ERR_METHOD_NOT_IMPLEMENTED, ERR_OUT_OF_RANGE, ERR_STREAM_DESTROYED, ERR_SYSTEM_ERROR } } = require('internal/errors');
const { validateBoolean, validateFunction, validateInteger, validateObject } = require('internal/validators');
const { getOptions, copyObject, getValidatedFd, getValidatedPath, kRef, kUnref } = require('internal/fs_utils');
const { Readable, Writable, finished } = require('stream');
const fs = require('fs');
const { getUserDefaultHighWaterMark } = require('internal/streams/state');
const kIoDone = Symbol('kIoDone'), kIsPerformingIO = Symbol('kIsPerformingIO'), kFs = Symbol('kFs'), kHandle = Symbol('kHandle');
void ERR_SYSTEM_ERROR;

function importFd(stream, options) {
  if (typeof options.fd === 'number') { stream[kFs] = options.fs || fs; return options.fd; }
  if (typeof options.fd === 'object' && options.fd?.[Symbol.for('bode.filehandle')]) {
    if (options.fs) throw new ERR_METHOD_NOT_IMPLEMENTED('FileHandle with fs');
    const h = options.fd;
    stream[kHandle] = h;
    h[kRef]();
    stream[kFs] = {
      read: (fd, buf, off, len, pos, cb) => h.read(buf, off, len, pos).then((r) => cb(null, r.bytesRead, r.buffer), (e) => cb(e, 0, buf)),
      write: (fd, buf, off, len, pos, cb) => h.write(buf, off, len, pos).then((r) => cb(null, r.bytesWritten, r.buffer), (e) => cb(e, 0, buf)),
      writev: (fd, bufs, pos, cb) => h.writev(bufs, pos).then((r) => cb(null, r.bytesWritten, r.buffers), (e) => cb(e, 0, bufs)),
      fsync: (fd, cb) => h.sync().then(() => cb(), cb),
      close: (fd, cb) => { h[kUnref](); h.close().then(() => cb(), cb); },
    };
    h.on('close', stream.close.bind(stream));
    return options.fd.fd;
  }
  throw new ERR_INVALID_ARG_TYPE('options.fd', ['number', 'FileHandle'], options.fd);
}
function checkWindowsHandle({ fd, windowsHandle }) {
  if (windowsHandle == null) return;
  if (fd != null) throw new ERR_INCOMPATIBLE_OPTION_PAIR('windowsHandle', 'fd');
  throw new ERR_FEATURE_UNAVAILABLE_ON_PLATFORM('windowsHandle');
}
function construct(callback) {
  if (typeof this.fd === 'number') { callback(); return; }
  if (this.open !== openWrite && this.open !== openRead) {
    const orig = this.emit;
    this.emit = function(...args) {
      if (args[0] === 'open') { this.emit = orig; callback(); Reflect.apply(orig, this, args); } else if (args[0] === 'error') { this.emit = orig; callback(args[1]); } else Reflect.apply(orig, this, args);
    };
    this.open();
    return;
  }
  this[kFs].open(this.path, this.flags, this.mode, (er, fd) => {
    if (er) { callback(er); return; }
    this.fd = fd;
    callback();
    this.emit('open', this.fd);
    this.emit('ready');
  });
}
function openRead() {}
function openWrite() {}
function close(stream, err, cb) {
  if (typeof stream.fd !== 'number') { cb(err); return; }
  const { fd } = stream;
  if (stream.flush) { stream[kFs].fsync(fd, (e) => doClose(e || err)); return; }
  doClose(err);
  function doClose(e) { stream[kFs].close(fd, (er) => cb(er || e)); stream.fd = null; }
}
const checkFs = (o, names) => { for (const n of names) if (o.fs?.[n] !== undefined || o.fs) { if (o.fs) validateFunction(o.fs[n], `options.fs.${n}`); } };

function ReadStream(path, options) {
  if (!(this instanceof ReadStream)) return new ReadStream(path, options);
  options = copyObject(getOptions(options, { __proto__: null }));
  if (options.highWaterMark === undefined) options.highWaterMark = getUserDefaultHighWaterMark() ?? 64 * 1024;
  checkWindowsHandle(options);
  if (options.autoDestroy === undefined) options.autoDestroy = false;
  if (options.fd == null) {
    this.fd = null;
    this[kFs] = options.fs || fs;
    if (options.fs) { validateFunction(this[kFs].open, 'options.fs.open'); }
    this.path = getValidatedPath(path);
    this.flags = options.flags === undefined ? 'r' : options.flags;
    this.mode = options.mode === undefined ? 0o666 : options.mode;
  } else this.fd = getValidatedFd(importFd(this, options));
  options.autoDestroy = options.autoClose === undefined ? true : options.autoClose;
  if (options.fs) validateFunction(this[kFs].read, 'options.fs.read');
  if (options.autoDestroy && options.fs) validateFunction(this[kFs].close, 'options.fs.close');
  this.start = options.start;
  this.end = options.end;
  this.pos = undefined;
  this.bytesRead = 0;
  this[kIsPerformingIO] = false;
  if (this.start !== undefined) { validateInteger(this.start, 'start', 0); this.pos = this.start; }
  if (this.end === undefined) this.end = Infinity;
  else if (this.end !== Infinity) {
    validateInteger(this.end, 'end', 0);
    if (this.start !== undefined && this.start > this.end) throw new ERR_OUT_OF_RANGE('start', `<= "end" (here: ${this.end})`, this.start);
  }
  Reflect.apply(Readable, this, [options]);
  if (options.encoding) this.setEncoding(options.encoding);
}
Object.setPrototypeOf(ReadStream.prototype, Readable.prototype);
Object.setPrototypeOf(ReadStream, Readable);
Object.defineProperty(ReadStream.prototype, 'autoClose', { __proto__: null, get() { if (this._readableState === undefined) throw new ERR_INVALID_THIS('ReadStream'); return this._readableState.autoDestroy; }, set(v) { this._readableState.autoDestroy = v; } });
ReadStream.prototype.open = openRead;
ReadStream.prototype._construct = construct;
ReadStream.prototype._read = function(n) {
  n ||= 64 * 1024; // a mark of 0 means to read only on demand
  n = this.pos !== undefined ? Math.min(this.end - this.pos + 1, n) : Math.min(this.end - this.bytesRead + 1, n);
  if (n <= 0) { this.push(null); return; }
  const buf = Buffer.allocUnsafeSlow(n);
  this[kIsPerformingIO] = true;
  this[kFs].read(this.fd, buf, 0, n, this.pos, (er, bytesRead, b) => {
    this[kIsPerformingIO] = false;
    if (this.destroyed) { this.emit(kIoDone, er); return; }
    if (er) { require('internal/streams/destroy').errorOrDestroy(this, er); return; }
    if (bytesRead > 0) {
      if (this.pos !== undefined) this.pos += bytesRead;
      this.bytesRead += bytesRead;
      if (bytesRead !== b.length) { const dst = Buffer.allocUnsafeSlow(bytesRead); b.copy(dst, 0, 0, bytesRead); b = dst; }
      this.push(b);
    } else this.push(null);
  });
};
ReadStream.prototype._destroy = function(err, cb) {
  if (this[kIsPerformingIO]) this.once(kIoDone, (er) => close(this, err || er, cb)); else close(this, err, cb);
};
ReadStream.prototype.close = function(cb) { if (typeof cb === 'function') finished(this, cb); this.destroy(); };
Object.defineProperty(ReadStream.prototype, 'pending', { __proto__: null, get() { return this.fd === null; }, configurable: true });

function WriteStream(path, options) {
  if (!(this instanceof WriteStream)) return new WriteStream(path, options);
  options = copyObject(getOptions(options, { __proto__: null }));
  options.decodeStrings = true;
  checkWindowsHandle(options);
  if (options.fd == null) {
    this.fd = null;
    this[kFs] = options.fs || fs;
    if (options.fs) validateFunction(this[kFs].open, 'options.fs.open');
    this.path = getValidatedPath(path);
    this.flags = options.flags === undefined ? 'w' : options.flags;
    this.mode = options.mode === undefined ? 0o666 : options.mode;
  } else this.fd = getValidatedFd(importFd(this, options));
  options.autoDestroy = options.autoClose === undefined ? true : options.autoClose;
  if (options.fs) {
    if (!this[kFs].write && !this[kFs].writev) throw new ERR_INVALID_ARG_TYPE('options.fs.write', 'function', this[kFs].write);
    if (this[kFs].write) validateFunction(this[kFs].write, 'options.fs.write');
    if (this[kFs].writev) validateFunction(this[kFs].writev, 'options.fs.writev');
    if (options.autoDestroy) validateFunction(this[kFs].close, 'options.fs.close');
    if (options.flush) validateFunction(this[kFs].fsync, 'options.fs.fsync');
  }
  this.flush = options.flush ?? false;
  validateBoolean(this.flush, 'options.flush');
  if (!this[kFs].write) this._write = null;
  if (!this[kFs].writev) this._writev = null;
  this.start = options.start;
  this.pos = undefined;
  this.bytesWritten = 0;
  this[kIsPerformingIO] = false;
  if (this.start !== undefined) { validateInteger(this.start, 'start', 0); this.pos = this.start; }
  Reflect.apply(Writable, this, [options]);
  if (options.encoding) this.setDefaultEncoding(options.encoding);
}
Object.setPrototypeOf(WriteStream.prototype, Writable.prototype);
Object.setPrototypeOf(WriteStream, Writable);
Object.defineProperty(WriteStream.prototype, 'autoClose', { __proto__: null, get() { if (this._writableState === undefined) throw new ERR_INVALID_THIS('WriteStream'); return this._writableState.autoDestroy; }, set(v) { this._writableState.autoDestroy = v; } });
WriteStream.prototype.open = openWrite;
WriteStream.prototype._construct = construct;
function writeAll(stream, data, size, pos, cb, retries = 0) {
  stream[kFs].write(stream.fd, data, 0, size, pos, (er, bytesWritten, buffer) => {
    if (er?.code === 'EAGAIN') { er = null; bytesWritten = 0; }
    if (stream.destroyed || er) { cb(er || new ERR_STREAM_DESTROYED('write')); return; }
    stream.bytesWritten += bytesWritten;
    retries = bytesWritten ? 0 : retries + 1;
    size -= bytesWritten;
    if (pos !== undefined) pos += bytesWritten;
    if (retries > 5) cb(Object.assign(new Error('write failed'), { code: 'EAGAIN' }));
    else if (size) writeAll(stream, buffer.slice(bytesWritten), size, pos, cb, retries);
    else cb();
  });
}
function writevAll(stream, chunks, size, pos, cb, retries = 0) {
  stream[kFs].writev(stream.fd, chunks, pos ?? null, (er, bytesWritten, buffers) => {
    if (er?.code === 'EAGAIN') { er = null; bytesWritten = 0; }
    if (stream.destroyed || er) { cb(er || new ERR_STREAM_DESTROYED('writev')); return; }
    stream.bytesWritten += bytesWritten;
    retries = bytesWritten ? 0 : retries + 1;
    size -= bytesWritten;
    if (pos !== undefined) pos += bytesWritten;
    if (retries > 5) cb(Object.assign(new Error('writev failed'), { code: 'EAGAIN' }));
    else if (size) writevAll(stream, [Buffer.concat(buffers).subarray(bytesWritten)], size, pos, cb, retries);
    else cb();
  });
}
WriteStream.prototype._write = function(data, encoding, cb) {
  this[kIsPerformingIO] = true;
  writeAll(this, data, data.length, this.pos, (er) => {
    this[kIsPerformingIO] = false;
    if (this.destroyed) { cb(er); this.emit(kIoDone, er); return; }
    cb(er);
  });
  if (this.pos !== undefined) this.pos += data.length;
};
WriteStream.prototype._writev = function(data, cb) {
  const chunks = data.map((d) => d.chunk);
  const size = chunks.reduce((a, b) => a + b.length, 0);
  this[kIsPerformingIO] = true;
  writevAll(this, chunks, size, this.pos, (er) => {
    this[kIsPerformingIO] = false;
    cb(er);
    if (this.destroyed) this.emit(kIoDone, er);
  });
  if (this.pos !== undefined) this.pos += size;
};
WriteStream.prototype._destroy = function(err, cb) { if (this[kIsPerformingIO]) this.once(kIoDone, (er) => close(this, err || er, cb)); else close(this, err, cb); };
WriteStream.prototype.close = function(cb) {
  if (cb) { if (this.closed) { process.nextTick(cb); return; } this.on('close', cb); }
  if (!this.autoClose) this.on('finish', this.destroy);
  this.end();
};
WriteStream.prototype.destroySoon = WriteStream.prototype.end;
Object.defineProperty(WriteStream.prototype, 'pending', { __proto__: null, get() { return this.fd === null; }, configurable: true });
void checkFs; void validateObject;
module.exports = { ReadStream, WriteStream };
