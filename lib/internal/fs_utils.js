'use strict';
const { codes: { ERR_FS_EISDIR, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE }, determineSpecificType } = require('internal/errors');
const { validateObject, validateBoolean, validateBuffer, validateAbortSignal, validateInteger, validateInt32, validateOneOf, validateUint32, parseFileMode, validateFunction } = require('internal/validators');
const { assertEncoding } = require('internal/util');
const { toPathIfFileURL } = require('internal/url');
const C = require('internal/constants').fs;
const { S_IFMT } = C;

// ---- stats

class StatsBase {
  constructor(dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks) { Object.assign(this, { dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks }); }
}
const kPartial = { __proto__: null, atime: Symbol('partialAtimeNs'), mtime: Symbol('partialMtimeNs'), ctime: Symbol('partialCtimeNs'), birthtime: Symbol('kPartialBirthtimeNs') };
function Stats(dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks, atimeS, atimeNs, mtimeS, mtimeNs, ctimeS, ctimeNs, birthtimeS, birthtimeNs) {
  StatsBase_.call(this, dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks);
  this.atimeMs = atimeS * 1000 + atimeNs / 1e6;
  this.mtimeMs = mtimeS * 1000 + mtimeNs / 1e6;
  this.ctimeMs = ctimeS * 1000 + ctimeNs / 1e6;
  this.birthtimeMs = birthtimeS * 1000 + birthtimeNs / 1e6;
  this[kPartial.atime] = atimeNs;
  this[kPartial.mtime] = mtimeNs;
  this[kPartial.ctime] = ctimeNs;
  this[kPartial.birthtime] = birthtimeNs;
}
function StatsBase_(dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks) {
  this.dev = dev; this.mode = mode; this.nlink = nlink; this.uid = uid; this.gid = gid; this.rdev = rdev; this.blksize = blksize; this.ino = ino; this.size = size; this.blocks = blocks;
}
void StatsBase;
Object.defineProperty(StatsBase_, 'name', { value: 'StatsBase' });
Object.setPrototypeOf(Stats.prototype, StatsBase_.prototype);
Object.setPrototypeOf(Stats, StatsBase_);
const mode = (self) => Number(self.mode) & S_IFMT;
for (const [name, bit] of [['isDirectory', C.S_IFDIR], ['isFile', C.S_IFREG], ['isBlockDevice', C.S_IFBLK], ['isCharacterDevice', C.S_IFCHR], ['isSymbolicLink', C.S_IFLNK], ['isFIFO', C.S_IFIFO], ['isSocket', C.S_IFSOCK]]) {
  StatsBase_.prototype[name] = function() { return this._checkModeProperty(bit); };
}
const toDate = (ms) => new Date(Math.round(Number(ms)));
const own = (self, name, value) => { Object.defineProperty(self, name, { __proto__: null, value, writable: true, enumerable: true, configurable: true }); return value; };
/** An accessor that works a value out the first time it is asked for. */
const late = (name, read) => ({ __proto__: null, enumerable: true, configurable: true, get() { return own(this, name, read(this)); }, set(value) { own(this, name, value); } });
const instant = (ns) => {
  if (globalThis.Temporal === undefined) throw new (require('internal/errors').codes.ERR_NO_TEMPORAL)();
  return new Temporal.Instant(ns);
};
const dates = {}, instants = {}, bigInstants = {};
for (const n of ['atime', 'mtime', 'ctime', 'birthtime']) {
  const at = `${n}Instant`;
  dates[n] = late(n, (self) => toDate(self[`${n}Ms`]));
  instants[at] = late(at, (self) => instant(BigInt(Math.floor(self[`${n}Ms`] / 1000)) * 1000000000n + BigInt(self[kPartial[n]])));
  bigInstants[at] = late(at, (self) => instant(self[`${n}Ns`]));
}
Object.defineProperties(Stats.prototype, { ...dates, ...instants });
Stats.prototype._checkModeProperty = function(bit) { return mode(this) === bit; };
function BigIntStats(...f) { StatsBase_.apply(this, f); [this.atimeMs, this.mtimeMs, this.ctimeMs, this.birthtimeMs, this.atimeNs, this.mtimeNs, this.ctimeNs, this.birthtimeNs] = f.slice(10); }
Object.setPrototypeOf(BigIntStats.prototype, StatsBase_.prototype);
Object.setPrototypeOf(BigIntStats, StatsBase_);
Object.defineProperties(BigIntStats.prototype, { ...dates, ...bigInstants });
BigIntStats.prototype._checkModeProperty = Stats.prototype._checkModeProperty;
/** Builds a Stats from the raw numbers of sys.stat. */
function makeStats(a, bigint) {
  if (!bigint) return new Stats(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12], a[13], a[14], a[15], a[16], a[17]);
  const ns = (i) => BigInt(a[i]) * 1000000000n + BigInt(a[i + 1]);
  const t = [ns(10), ns(12), ns(14), ns(16)];
  return new BigIntStats(...a.slice(0, 10).map(BigInt), ...t.map((v) => v / 1000000n), ...t);
}

// ---- directory entries

const typeNames = [['isDirectory', C.UV_DIRENT_DIR], ['isFile', C.UV_DIRENT_FILE], ['isBlockDevice', C.UV_DIRENT_BLOCK], ['isCharacterDevice', C.UV_DIRENT_CHAR], ['isSymbolicLink', C.UV_DIRENT_LINK], ['isFIFO', C.UV_DIRENT_FIFO], ['isSocket', C.UV_DIRENT_SOCKET]];
const kType = Symbol('type');
class Dirent {
  constructor(name, type, path) { this.name = name; this.parentPath = path; this[kType] = type; }
}
for (const [n, t] of typeNames) Object.defineProperty(Dirent.prototype, n, { value: { [n]() { return this[kType] === t; } }[n], writable: true, configurable: true, enumerable: false });
class DirentFromStats extends Dirent {
  constructor(name, stats, path) { super(name, null, path); this[Symbol('stats')] = stats; Object.defineProperty(this, 'st', { value: stats, enumerable: false }); }
}
Object.defineProperty(DirentFromStats, 'name', { value: 'Dirent' });
for (const [n] of typeNames) Object.defineProperty(DirentFromStats.prototype, n, { value: { [n]() { return this.st[n](); } }[n], writable: true, configurable: true, enumerable: false });
// d_type of getdents to UV_DIRENT_*
const fromDType = { 4: C.UV_DIRENT_DIR, 8: C.UV_DIRENT_FILE, 6: C.UV_DIRENT_BLOCK, 2: C.UV_DIRENT_CHAR, 10: C.UV_DIRENT_LINK, 1: C.UV_DIRENT_FIFO, 12: C.UV_DIRENT_SOCKET };

// ---- arguments

// What the permission model checks has to be what is opened: nothing that the program can replace, such as the methods of Buffer, may come between.
const FastBuffer = Buffer[Symbol.species];
/** The bytes of a path as text, and with a character for each byte. */
const textOfBytes = (bytes) => sys.decode(bytes, 0, 0, bytes.length), latin1OfBytes = (bytes) => sys.decode(bytes, 1, 0, bytes.length);
/** A Buffer of its own with the bytes of a view. */
function copyBytes(view) { const { buffer, byteLength } = new Uint8Array(view); return new FastBuffer(buffer, 0, byteLength); }
/** The bytes of a text; with `latin1`, a byte for each character. */
function bytesOfText(text, latin1 = false) {
  const n = latin1 ? text.length : sys.byteLength(text, 0), bytes = new FastBuffer(n);
  if (n > 0) sys.encodeInto(bytes, text, latin1 ? 1 : 0, 0, n);
  return bytes;
}
/** Bytes and texts in one Buffer. */
function joinBytes(...parts) {
  const all = parts.map((p) => (typeof p === 'string' ? bytesOfText(p) : p)), out = new FastBuffer(all.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of all) { out.set(b, at); at += b.length; }
  return out;
}
function nullCheck(path, name) {
  if (typeof path === 'string' ? path.includes('\u0000') : path.includes(0)) throw new ERR_INVALID_ARG_VALUE(name, path, 'must be a string, Uint8Array, or URL without null bytes');
}
function validatePath(path, name = 'path') {
  if (typeof path !== 'string' && !(guarded ? isBytes(path) : path instanceof Uint8Array)) throw new ERR_INVALID_ARG_TYPE(name, ['string', 'Buffer', 'URL'], path);
  nullCheck(path, name);
}
/** With permissions in force a path given as bytes is copied, so that what is checked is what is used later. */
let guarded;
const readOptions = () => { guarded = ['--permission', '--permission-audit'].some((o) => require('internal/options').getOption(o)); };
readOptions();
const isBytes = (path) => require('util/types').isUint8Array(path); // whatever `instanceof` is told
const steady = (path) => (guarded && typeof path !== 'string' && isBytes(path) ? copyBytes(path) : path);
function getValidatedPath(p, name = 'path') { const path = steady(toPathIfFileURL(p)); validatePath(path, name); return path; }
function getValidatedFd(fd, name = 'fd') { if (fd === 0) return 0; /* not -0 */ validateInt32(fd, name, 0); return fd; }

// What Node checks in C++ has texts of its own.
const native = new WeakSet();
const coded = (E, code, message) => { const err = new E(message); err.code = code; native.add(err); return err; };
function getNativeFd(fd) {
  if (typeof fd !== 'number') throw coded(TypeError, 'ERR_INVALID_ARG_TYPE', `The "fd" argument must be of type number. Received ${typeof fd === 'bigint' ? `type bigint (${fd})` : determineSpecificType(fd)}`);
  const out = fd < 0 || fd > 2147483647;
  if (out || !Number.isInteger(fd)) throw coded(RangeError, 'ERR_OUT_OF_RANGE', `The value of "fd" is out of range. It must be ${out && Math.abs(fd) !== Infinity ? '>= 0 && <= 2147483647' : 'an integer'}. Received ${fd}`);
  return fd === 0 ? 0 : fd; // not -0
}
/** A mode for access() or copyFile(). */
function getNativeMode(mode, otherwise) {
  if (mode === undefined || mode === null) return otherwise;
  if (typeof mode !== 'number') throw coded(TypeError, 'ERR_INVALID_ARG_TYPE', 'mode must be int32 or null/undefined');
  if (!Number.isFinite(mode)) throw coded(RangeError, 'ERR_OUT_OF_RANGE', 'mode is out of range');
  if (mode >= 2 ** 31 || mode < 0 || Math.trunc(mode) > 7) throw coded(RangeError, 'ERR_OUT_OF_RANGE', 'mode is out of range: >= 0 && <= 7');
  return Math.trunc(mode);
}

function getOptions(options, defaults = { __proto__: null }) {
  if (options == null || typeof options === 'function') return defaults;
  if (typeof options === 'string') { defaults = { ...defaults }; defaults.encoding = options; options = defaults; } else if (typeof options !== 'object') throw new ERR_INVALID_ARG_TYPE('options', ['string', 'Object'], options);
  if (options.encoding !== 'buffer') assertEncoding(options.encoding);
  if (options.signal !== undefined) validateAbortSignal(options.signal, 'options.signal');
  return options;
}
function copyObject(source) { const t = {}; for (const k in source) t[k] = source[k]; return t; }

const flagNames = { __proto__: null };
{
  const { O_APPEND: A, O_CREAT: CR, O_EXCL: X, O_RDONLY: R, O_RDWR: RW, O_SYNC: S, O_TRUNC: T, O_WRONLY: W } = C;
  Object.assign(flagNames, { 'r': R, 'rs': R | S, 'sr': R | S, 'r+': RW, 'rs+': RW | S, 'sr+': RW | S, 'w': T | CR | W, 'wx': T | CR | W | X, 'xw': T | CR | W | X, 'w+': T | CR | RW, 'wx+': T | CR | RW | X, 'xw+': T | CR | RW | X,
    'a': A | CR | W, 'ax': A | CR | W | X, 'xa': A | CR | W | X, 'as': A | CR | W | S, 'sa': A | CR | W | S, 'a+': A | CR | RW, 'ax+': A | CR | RW | X, 'xa+': A | CR | RW | X, 'as+': A | CR | RW | S, 'sa+': A | CR | RW | S });
}
function stringToFlags(flags, name = 'flags') {
  if (typeof flags === 'number') { validateInt32(flags, name); return flags; }
  if (flags == null) return C.O_RDONLY;
  const v = typeof flags === 'string' ? flagNames[flags] : undefined;
  if (v === undefined) throw new ERR_INVALID_ARG_VALUE('flags', flags);
  return v;
}
function toUnixTimestamp(time, name = 'time') {
  if (typeof time === 'string' && +time == time) return +time;
  if (Number.isFinite(time)) return time < 0 ? Date.now() / 1000 : time;
  if (sys.kindOf(Object(time)) === 'Date') return Date.prototype.getTime.call(time) / 1000;
  throw new ERR_INVALID_ARG_TYPE(name, ['Date', 'Time in seconds'], time);
}
const UTIME_OMIT = 0x3ffffffe;
/** Seconds (possibly fractional) as [seconds, nanoseconds], cut off as libuv does. An invalid date leaves the time of the file as it is. */
function splitTime(t) {
  if (Number.isNaN(t)) return [0, UTIME_OMIT];
  const s = Math.floor(t);
  return [s, Math.trunc((t - s) * 1e9)];
}
function validateOffsetLengthRead(offset, length, bufferLength) {
  if (offset < 0) throw new ERR_OUT_OF_RANGE('offset', '>= 0', offset);
  if (length < 0) throw new ERR_OUT_OF_RANGE('length', '>= 0', length);
  if (offset + length > bufferLength) throw new ERR_OUT_OF_RANGE('length', `<= ${bufferLength - offset}`, length);
}
function validateOffsetLengthWrite(offset, length, byteLength) {
  if (offset > byteLength) throw new ERR_OUT_OF_RANGE('offset', `<= ${byteLength}`, offset);
  if (length > byteLength - offset) throw new ERR_OUT_OF_RANGE('length', `<= ${byteLength - offset}`, length);
  if (length < 0) throw new ERR_OUT_OF_RANGE('length', '>= 0', length);
  validateInt32(length, 'length', 0);
}
function validatePosition(position, name, length) {
  if (typeof position === 'number') validateInteger(position, name, -1);
  else if (typeof position === 'bigint') { const max = 2n ** 63n - 1n - BigInt(length ?? 0); if (!(position >= -1n && position <= max)) throw new ERR_OUT_OF_RANGE(name, `>= -1 && <= ${max}`, position); } else throw new ERR_INVALID_ARG_TYPE(name, ['integer', 'bigint'], position);
}
function validateBufferArray(buffers, name = 'buffers') {
  if (!Array.isArray(buffers)) throw new ERR_INVALID_ARG_TYPE(name, 'ArrayBufferView[]', buffers);
  for (const b of buffers) if (!ArrayBuffer.isView(b)) throw new ERR_INVALID_ARG_TYPE(name, 'ArrayBufferView[]', buffers);
  return buffers;
}
function validateRmOptions(path, options, expectDirectory, st = sys.stat(1, path)) {
  options = validateRmdirOptions(options, { recursive: false, force: false, retryDelay: 100, maxRetries: 0 });
  validateBoolean(options.force, 'options.force');
  if (typeof st === 'number') return { options, missing: st };
  const isDir = (st[1] & S_IFMT) === C.S_IFDIR;
  if (expectDirectory && !isDir) return { options, notDir: true };
  if (isDir && !options.recursive) throw new ERR_FS_EISDIR({ code: 'EISDIR', message: 'is a directory', path, syscall: 'rm', errno: 21 });
  return { options, isDir };
}
function validateRmdirOptions(options, defaults = { retryDelay: 100, maxRetries: 0, recursive: false }) {
  if (options === undefined) return defaults;
  validateObject(options, 'options');
  options = { ...defaults, ...options };
  validateBoolean(options.recursive, 'options.recursive');
  validateInt32(options.retryDelay, 'options.retryDelay', 0);
  validateUint32(options.maxRetries, 'options.maxRetries');
  return options;
}
function validateSymlinkType(type) { validateOneOf(type, 'type', ['dir', 'file', 'junction', null, undefined]); }
function validateReadBuffer({ buffer }) {
  if (buffer !== undefined && typeof buffer !== 'function' && !ArrayBuffer.isView(buffer)) throw new ERR_INVALID_ARG_TYPE('options.buffer', ['Buffer', 'TypedArray', 'DataView', 'Function'], buffer);
}
/** The buffer that options.buffer gives for a file of that size, and what to call it in errors. */
function readFileBuffer({ buffer }, size) {
  const name = typeof buffer === 'function' ? 'options.buffer().byteLength' : 'options.buffer.byteLength';
  const view = typeof buffer === 'function' ? buffer(size) : buffer;
  validateBuffer(view, 'options.buffer()');
  if (size > view.byteLength) throw new ERR_INVALID_ARG_VALUE(name, view.byteLength, `is smaller than the file size of ${size} bytes`);
  return { view: Buffer.from(view.buffer, view.byteOffset, view.byteLength), name };
}
const getStatOptions = (o) => (typeof o === 'function' || o == null ? {} : o);
/** What `check` says of a value, but only after a missing callback. */
function afterCallback(check, value) { try { return check(value); } catch (err) { native.add(err); throw err; } }

require('internal/moment').holds({ renew: readOptions });
module.exports = {
  textOfBytes, latin1OfBytes, copyBytes, bytesOfText, joinBytes, Stats, BigIntStats, makeStats, Dirent, DirentFromStats, fromDType, steady, getValidatedPath, getValidatedFd, getNativeFd, getNativeMode, isNative: (err) => native.has(err), afterCallback, validatePath, getOptions, copyObject, stringToFlags, toUnixTimestamp, splitTime, parseFileMode, validateFunction,
  validateOffsetLengthRead, validateOffsetLengthWrite, validatePosition, validateBufferArray, validateReadBuffer, readFileBuffer, validateRmOptions, validateRmdirOptions, validateSymlinkType, getStatOptions, nullCheck, S_IFMT,
  kRef: Symbol('kRef'), kUnref: Symbol('kUnref'), // of a FileHandle: a stream begins to use it, and is done with it
};
