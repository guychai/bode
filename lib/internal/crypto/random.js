'use strict';
// Random bytes, integers and UUIDs, all from the kernel's getrandom(2).
const { codes: { ERR_INVALID_ARG_TYPE, ERR_OUT_OF_RANGE }, uvException } = require('internal/errors');
const { validateNumber, validateBoolean, validateFunction, validateObject } = require('internal/validators');
const { isAnyArrayBuffer, isTypedArray } = require('util/types');
const { isBytes, byteLengthOf, bytesOf, getterOf, runJob, FastBuffer } = require('internal/crypto/util');
const { AsyncResource } = require('async_hooks');
const loop = require('internal/loop');

let kMaxPossibleLength;
// (once more when a program asks for this module, which the library's image has loaded before the program could change that)
(module.refresh = () => { kMaxPossibleLength = Math.min(require('buffer').kMaxLength, 2 ** 31 - 1); })();
const kElementSizes = { __proto__: null, Int8Array: 1, Uint8Array: 1, Uint8ClampedArray: 1, Int16Array: 2, Uint16Array: 2, Float16Array: 2, Int32Array: 4, Uint32Array: 4, Float32Array: 4, Float64Array: 8, BigInt64Array: 8, BigUint64Array: 8 };
const brandOf = getterOf(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag);
const elementSize = (v) => kElementSizes[brandOf(v)] ?? 1;

/** Nothing at all may be written to these. */
function assertMutable(buf) {
  if (sys.isImmutable(buf)) throw Object.assign(new TypeError("The 'buf' argument must not be backed by an immutable ArrayBuffer"), { code: 'ERR_INVALID_ARG_VALUE' });
}
const noteSync = () => { if (loop.traceSync) loop.noteSync(); };
function fill(buf, offset, size) {
  const r = sys.cryptoRandom(buf, offset, size);
  if (r < 0) throw uvException(r, 'getrandom');
}
function* fillSteps(buf, offset, size) {
  const r = yield [sys.cryptoRandom, buf, offset, size];
  if (r < 0) throw uvException(r, 'getrandom');
}
function assertOffset(offset, element, length) {
  validateNumber(offset, 'offset');
  offset *= element;
  const max = Math.min(length, kMaxPossibleLength);
  if (Number.isNaN(offset) || offset > max || offset < 0) throw new ERR_OUT_OF_RANGE('offset', `>= 0 && <= ${max}`, offset);
  return offset >>> 0;
}
function assertSize(size, element, offset, length) {
  validateNumber(size, 'size');
  size *= element;
  if (Number.isNaN(size) || size > kMaxPossibleLength || size < 0) throw new ERR_OUT_OF_RANGE('size', `>= 0 && <= ${kMaxPossibleLength}`, size);
  if (size + offset > length) throw new ERR_OUT_OF_RANGE('size + offset', `<= ${length}`, size + offset);
  return size >>> 0;
}
function randomBytes(size, callback) {
  size = assertSize(size, 1, 0, Infinity);
  if (callback !== undefined) validateFunction(callback, 'callback');
  const buf = new FastBuffer(size);
  if (callback === undefined) { noteSync(); fill(buf, 0, size); return buf; }
  runJob('RANDOMBYTESREQUEST', () => fillSteps(buf, 0, size), (job, error) => Reflect.apply(callback, job, error ? [error] : [null, buf]));
}
function randomFillSync(buf, offset = 0, size) {
  if (!isBytes(buf)) throw new ERR_INVALID_ARG_TYPE('buf', ['ArrayBuffer', 'ArrayBufferView'], buf);
  const element = elementSize(buf), length = byteLengthOf(buf);
  offset = assertOffset(offset, element, length);
  size = size === undefined ? length - offset : assertSize(size, element, offset, length);
  if (size > 0) { assertMutable(buf); noteSync(); fill(buf, offset, size); }
  return buf;
}
function randomFill(buf, offset, size, callback) {
  if (!isBytes(buf)) throw new ERR_INVALID_ARG_TYPE('buf', ['ArrayBuffer', 'ArrayBufferView'], buf);
  const element = elementSize(buf), length = byteLengthOf(buf);
  const count = isTypedArray(buf) ? length / element : length;
  if (typeof offset === 'function') { callback = offset; offset = 0; size = isTypedArray(buf) ? count : undefined; }
  else if (typeof size === 'function') { callback = size; size = count - offset; }
  else validateFunction(callback, 'callback');
  offset = assertOffset(offset, element, length);
  size = size === undefined ? length - offset : assertSize(size, element, offset, length);
  if (size === 0) { callback(null, buf); return; }
  assertMutable(buf);
  runJob('RANDOMBYTESREQUEST', () => fillSteps(bytesOf(buf), offset, size), (job, error) => Reflect.apply(callback, job, error ? [error] : [null, buf]));
}

const RAND_MAX = 0xFFFFFFFFFFFF;
const cache = new FastBuffer(6 * 1024);
let cacheAt = cache.length;
const waiting = []; // calls with a callback that came while a thread filled the cache
/** An integer in [min, max). Values that would make some results more likely are drawn again. */
function randomInt(min, max, callback) {
  const minNotSpecified = max === undefined || typeof max === 'function';
  if (minNotSpecified) { callback = max; max = min; min = 0; }
  const isSync = callback === undefined;
  if (!isSync) validateFunction(callback, 'callback');
  if (!Number.isSafeInteger(min)) throw new ERR_INVALID_ARG_TYPE('min', 'a safe integer', min);
  if (!Number.isSafeInteger(max)) throw new ERR_INVALID_ARG_TYPE('max', 'a safe integer', max);
  if (max <= min) throw new ERR_OUT_OF_RANGE('max', `greater than the value of "min" (${min})`, max);
  const range = max - min;
  if (!(range <= RAND_MAX)) throw new ERR_OUT_OF_RANGE(`max${minNotSpecified ? '' : ' - min'}`, `<= ${RAND_MAX}`, range);
  const limit = RAND_MAX - (RAND_MAX % range);
  for (;;) {
    if (cacheAt === cache.length && !isSync) {
      waiting.push([min, max, waiting.length === 0 ? callback : AsyncResource.bind(callback)]);
      if (waiting.length === 1) randomFill(cache, (error) => {
        if (!error) cacheAt = 0;
        for (const [from, to, then] of waiting.splice(0)) if (error) process.nextTick(then, error); else randomInt(from, to, then);
      });
      return;
    }
    if (cacheAt === cache.length) { fill(cache, 0, cache.length); cacheAt = 0; }
    const x = cache.readUIntBE(cacheAt, 6);
    cache.fill(0, cacheAt, cacheAt += 6);
    if (x < limit) {
      const n = (x % range) + min;
      if (isSync) return n;
      process.nextTick(callback, undefined, n);
      return;
    }
  }
}

const kBatch = 128;
let uuids, uuidText = '', uuidAt = kBatch;
/** 16 random bytes, by default from a batch; each is given out once. */
function uuidBytes(options) {
  if (options !== undefined) validateObject(options, 'options');
  const { disableEntropyCache = false } = options || {};
  validateBoolean(disableEntropyCache, 'options.disableEntropyCache');
  const bytes = new FastBuffer(16);
  if (disableEntropyCache) { fill(bytes, 0, 16); return bytes; }
  uuids ??= new FastBuffer(16 * kBatch);
  if (uuidAt === kBatch) { fill(uuids, 0, uuids.length); uuidText = ''; uuidAt = 0; }
  bytes.set(uuids.subarray(uuidAt * 16, ++uuidAt * 16));
  return bytes;
}
function formatUUID(b, version) {
  b[6] = (b[6] & 0x0f) | version;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
// Writes a whole batch at once, as a text of 36 characters for each.
let uuidRoom;
function writeUUIDs() {
  if (uuidAt === kBatch) { uuids ??= new FastBuffer(16 * kBatch); fill(uuids, 0, uuids.length); uuidAt = 0; }
  uuidRoom ??= new FastBuffer(36 * kBatch);
  const bytes = uuids, room = uuidRoom, count = 16 * kBatch;
  for (let from = uuidAt * 16, to = uuidAt * 36; from < count; from++) {
    const i = from & 15;
    let byte = bytes[from];
    if (i >= 4 && i <= 10 && (i & 1) === 0) {
      room[to++] = 45;
      if (i === 6) byte = (byte & 0x0f) | 0x40; else if (i === 8) byte = (byte & 0x3f) | 0x80;
    }
    // (87 + 10 is an a; no branch, as nobody can tell which way it would go)
    const high = byte >> 4, low = byte & 15;
    room[to] = high + 48 + (((9 - high) >> 31) & 39);
    room[to + 1] = low + 48 + (((9 - low) >> 31) & 39);
    to += 2;
  }
  uuidText = room.latin1Slice(0, 36 * kBatch);
}
const randomUUID = function randomUUID(options) {
  if (options !== undefined) return formatUUID(uuidBytes(options), 0x40);
  if (uuidAt === kBatch || uuidText === '') writeUUIDs();
  const at = uuidAt++ * 36;
  return uuidText.slice(at, at + 36);
};
function randomUUIDv7(options) {
  const bytes = uuidBytes(options);
  bytes.writeUIntBE(Date.now(), 0, 6);
  return formatUUID(bytes, 0x70);
}

/** crypto.getRandomValues() of WebCrypto. */
function getRandomValues(data) {
  const kind = brandOf(data);
  if (kind === undefined || kind.startsWith('Float')) throw new DOMException('The data argument must be an integer-type TypedArray', 'TypeMismatchError');
  if (byteLengthOf(data) > 65536) throw new QuotaExceededError('The requested length exceeds 65,536 bytes');
  return randomFillSync(data);
}
/** Numbers drawn ahead are given out once: neither two threads nor two processes from one snapshot may have the same. */
function forget() { waiting.length = 0; cache.fill(0); cacheAt = cache.length; uuids = uuidRoom = undefined; uuidText = ''; uuidAt = kBatch; }
require('internal/moment').holds({ forget });
module.exports = { getRandomValues, randomBytes, randomFill, randomFillSync, randomInt, randomUUID, randomUUIDv7, fillSteps };
