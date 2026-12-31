'use strict';
const { codes: { ERR_BUFFER_OUT_OF_BOUNDS, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_BUFFER_SIZE, ERR_MISSING_ARGS, ERR_OUT_OF_RANGE, ERR_UNKNOWN_ENCODING, ERR_INVALID_STATE }, genericNodeError } = require('internal/errors');
const { validateArray, validateBuffer, validateInteger, validateNumber, validateString } = require('internal/validators');
const { inspect: utilInspect, getOwnNonIndexProperties } = require('internal/inspect');
const { markAsUntransferable } = require('internal/worker/js_transferable');
const { normalizeEncoding, kEmptyObject, defineLazyProperties, deprecate } = require('internal/util');

const kMaxLength = 2 ** 53 - 1;
const kStringMaxLength = 2 ** 29 - 24;
const encId = { __proto__: null, utf8: 0, latin1: 1, ascii: 2, utf16le: 3, hex: 4, base64: 5, base64url: 6 };
/** The number of an encoding by any of its names, undefined if there is none. */
function encodingId(name) {
  switch (name) {
    case 'utf8': case 'utf-8': return 0;
    case 'latin1': case 'binary': return 1;
    case 'hex': return 4;
    case 'base64': return 5;
    default: return encId[knownEncoding(name)];
  }
}
/** The same as text, where any value stands for its text and the empty one for nothing (getEncodingOps() in Node). */
function knownEncoding(name) { if (typeof name !== 'string') name = `${name}`; return name === '' ? undefined : normalizeEncoding(name); }

const TypedArrayProto = Object.getPrototypeOf(Uint8Array).prototype;
const typedArrayTag = Object.getOwnPropertyDescriptor(TypedArrayProto, Symbol.toStringTag).get;
const byteLengthOfU8 = Object.getOwnPropertyDescriptor(TypedArrayProto, 'byteLength').get;
/** The length that a view has, whatever a program says about it. */
const lengthOfTyped = Object.getOwnPropertyDescriptor(TypedArrayProto, 'length').get;
const isUint8Array = (v) => typedArrayTag.call(v) === 'Uint8Array';
const isAnyArrayBuffer = (v) => sys.isAnyBuffer(v);

class FastBuffer extends Uint8Array {
  constructor(bufferOrLength, byteOffset, length) { super(bufferOrLength, byteOffset, length); }
}

function Buffer(arg, encodingOrOffset, length) {
  warnDeprecated();
  if (typeof arg === 'number') {
    if (typeof encodingOrOffset === 'string') throw new ERR_INVALID_ARG_TYPE('string', 'string', arg);
    return Buffer.alloc(arg);
  }
  return Buffer.from(arg, encodingOrOffset, length);
}
let warned = false;
function warnDeprecated() {
  if (warned || process.noDeprecation) return;
  const { getOption } = require('internal/options');
  if (!getOption('--pending-deprecation')) {
    const site = sys.callSites(3).slice(20);
    if (/[\\/]node_modules[\\/]/.test(String(site[3]))) return;
  }
  warned = true;
  process.emitWarning('Buffer() is deprecated due to security and usability issues. Please use the Buffer.alloc(), Buffer.allocUnsafe(), or Buffer.from() methods instead.', 'DeprecationWarning', 'DEP0005', Buffer);
}
Object.defineProperty(Buffer, Symbol.species, { __proto__: null, configurable: true, enumerable: false, get() { return FastBuffer; } });
FastBuffer.prototype.constructor = Buffer;
Buffer.prototype = FastBuffer.prototype;
Object.setPrototypeOf(Buffer, Uint8Array);
// sys.newBytes and its like make a FastBuffer without its constructor
const bytesProto = FastBuffer.prototype;

// ---- pool

Buffer.poolSize = 64 * 1024;
const kPoolAlignment = 64, kMaxAlignment = 2 ** 30;
let poolSize, poolOffset, poolStart, allocPool; // offsets count from where the pool starts in its ArrayBuffer
function createPool() {
  poolSize = Buffer.poolSize;
  allocPool = new ArrayBuffer(poolSize + paddingOf(kPoolAlignment));
  poolStart = gapIn(allocPool, kPoolAlignment);
  markAsUntransferable(allocPool); // or transferring one buffer would empty the others
  poolOffset = 0;
}
/** Room that aligning needs: a multiple of 8, so that other typed arrays fit what follows. */
const paddingOf = (alignment) => Math.max(alignment, 8);
/** How far into an ArrayBuffer the first multiple of `alignment` is. */
function gapIn(buffer, alignment) {
  const over = Number(sys.ffiAddress(buffer) & BigInt(alignment - 1));
  return over === 0 ? 0 : alignment - over;
}
/** A buffer whose memory starts at a multiple of `alignment`. */
function aligned(size, alignment) {
  const buffer = new ArrayBuffer(size + paddingOf(alignment));
  return new FastBuffer(buffer, gapIn(buffer, alignment), size);
}
createPool();
// where its memory lies is not the same in another process or thread
require('internal/moment').holds({ forget() { allocPool = new ArrayBuffer(0); poolSize = poolOffset = poolStart = 0; }, renew: createPool });
function allocate(size) {
  if (size <= 0) return new FastBuffer();
  if (size < (Buffer.poolSize >>> 1)) {
    if (size > poolSize - poolOffset) createPool();
    return fromPool(size);
  }
  return raw(size);
}
function fromPool(size) {
  const b = sys.viewBytes(bytesProto, allocPool, poolStart + poolOffset, size) ?? new FastBuffer(allocPool, poolStart + poolOffset, size);
  poolOffset += size;
  if (poolOffset & 7) poolOffset = (poolOffset | 7) + 1;
  return b;
}
function allocateAligned(size, alignment) {
  if (size <= 0) return new FastBuffer();
  if (alignment > kPoolAlignment || size >= (Buffer.poolSize >>> 1)) return aligned(size, alignment);
  poolOffset = (poolOffset + alignment - 1) & ~(alignment - 1);
  if (size > poolSize - poolOffset) createPool();
  return fromPool(size);
}
function validateAlignment(size, alignment) {
  validateInteger(alignment, 'alignment', 1, kMaxAlignment);
  if ((alignment & (alignment - 1)) !== 0) throw new ERR_INVALID_ARG_VALUE('alignment', alignment, 'must be a power of two');
  const max = kMaxLength - paddingOf(alignment);
  if (size > max) throw new ERR_OUT_OF_RANGE('size', `<= ${max}`, size);
}

const validSize = (size) => validateNumber(size, 'size', 0, kMaxLength);
sys.hideFrames(validSize);
/** Allocation failures surface the way V8 reports them. */
function sized(size) { return sys.newBytes(bytesProto, size) ?? new FastBuffer(size); }
/** The same where Node asks the system itself for memory that it does not clear. */
function raw(size) {
  try { return sized(size); } catch { throw Object.assign(new RangeError('Failed to allocate memory'), { code: 'ERR_MEMORY_ALLOCATION_FAILED' }); }
}
Buffer.from = function from(value, encodingOrOffset, length) {
  if (typeof value === 'string') return fromString(value, encodingOrOffset);
  if (typeof value === 'object' && value !== null) {
    if (isAnyArrayBuffer(value)) return fromArrayBuffer(value, encodingOrOffset, length);
    const valueOf = value.valueOf && value.valueOf();
    if (valueOf != null && valueOf !== value && (typeof valueOf === 'string' || typeof valueOf === 'object')) return from(valueOf, encodingOrOffset, length);
    const b = fromObject(value);
    if (b) return b;
    if (typeof value[Symbol.toPrimitive] === 'function') {
      const primitive = value[Symbol.toPrimitive]('string');
      if (typeof primitive === 'string') return fromString(primitive, encodingOrOffset);
    }
  }
  throw new ERR_INVALID_ARG_TYPE('first argument', ['string', 'Buffer', 'ArrayBuffer', 'Array', 'Array-like Object'], value);
};
Buffer.copyBytesFrom = function copyBytesFrom(view, offset, length) {
  if (typedArrayTag.call(view) === undefined) throw new ERR_INVALID_ARG_TYPE('view', ['TypedArray'], view);
  const viewLength = view.length;
  if (viewLength === 0) return Buffer.alloc(0);
  let start = 0, end = viewLength;
  if (offset !== undefined) { validateInteger(offset, 'offset', 0); if (offset >= viewLength) return Buffer.alloc(0); start = offset; }
  if (length !== undefined) { validateInteger(length, 'length', 0); end = Math.min(start + length, viewLength); }
  const size = view.BYTES_PER_ELEMENT;
  return fromArrayLike(new Uint8Array(view.buffer, view.byteOffset + start * size, (end - start) * size));
};
Buffer.of = function of(...items) {
  const b = sized(items.length); // (memory of its own, not of the pool)
  for (let k = 0; k < items.length; k++) b[k] = items[k];
  return b;
};
function SlowBuffer(size) { validSize(size); return sized(size); }
Object.setPrototypeOf(SlowBuffer.prototype, Uint8Array.prototype);
Object.setPrototypeOf(SlowBuffer, Uint8Array);

// ---- from

Buffer.alloc = function alloc(size, fill, encoding) {
  validSize(size);
  if (fill !== undefined && fill !== 0 && size > 0) { const buf = raw(size); return _fill(buf, fill, 0, buf.length, encoding); }
  return sized(size);
};
const encoded = new Uint32Array(1); // the number of bytes that sys.encodeAt made
function fromString(string, encoding) {
  let id = 0;
  if (typeof encoding === 'string' && encoding.length > 0) {
    id = encodingId(encoding);
    if (id === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  }
  if (string.length === 0) return new FastBuffer();
  const text = sys.encodeAt(bytesProto, string, id, allocPool, poolStart + poolOffset, Buffer.poolSize >>> 1, encoded);
  if (text !== undefined) {
    // (not `text.length`, which a program can change: the next buffer would lie on this one)
    poolOffset = (poolOffset + encoded[0] + 7) & ~7;
    return text;
  }
  const ab = sys.encode(string, id);
  if (ab.byteLength < (Buffer.poolSize >>> 1)) {
    const b = allocate(ab.byteLength);
    if (ab.byteLength > 0) TypedArrayProto.set.call(b, new Uint8Array(ab));
    return b;
  }
  return new FastBuffer(ab);
}
function fromArrayBuffer(obj, byteOffset, length) {
  if (byteOffset === undefined) byteOffset = 0;
  else { byteOffset = +byteOffset; if (Number.isNaN(byteOffset)) byteOffset = 0; }
  const maxLength = obj.byteLength - byteOffset;
  if (maxLength < 0) throw new ERR_BUFFER_OUT_OF_BOUNDS('offset');
  if (length !== undefined) {
    length = +length;
    if (length > 0) { if (length > maxLength) throw new ERR_BUFFER_OUT_OF_BOUNDS('length'); } else length = 0;
  }
  // (undefined for a buffer whose size can change: without a length such a view follows it)
  const size = length === undefined ? maxLength : length;
  if (byteOffset >>> 0 === byteOffset && size >>> 0 === size) { const b = sys.viewBytes(bytesProto, obj, byteOffset, size); if (b !== undefined) return b; }
  return new FastBuffer(obj, byteOffset, length);
}
function fromArrayLike(obj) {
  if (obj.length <= 0) return new FastBuffer();
  const b = allocate(obj.length);
  if (sys.setBytes(b, obj, 0) === undefined) TypedArrayProto.set.call(b, obj, 0);
  return b;
}
function fromObject(obj) {
  if (obj.length !== undefined || isAnyArrayBuffer(obj.buffer)) {
    if (typeof obj.length !== 'number') return new FastBuffer();
    return fromArrayLike(obj);
  }
  if (obj.type === 'Buffer' && Array.isArray(obj.data)) return fromArrayLike(obj.data);
  return undefined;
}
Buffer.allocUnsafe = function allocUnsafe(size, alignment) {
  validSize(size);
  if (alignment === undefined) return allocate(size);
  validateAlignment(size, alignment);
  return allocateAligned(size, alignment);
};
Buffer.allocUnsafeSlow = function allocUnsafeSlow(size, alignment) {
  validSize(size);
  if (alignment === undefined) return raw(size);
  validateAlignment(size, alignment);
  return aligned(size, alignment);
};

Buffer.isBuffer = function isBuffer(b) { return b instanceof Buffer; };
Buffer.compare = function compare(buf1, buf2) {
  if (!isUint8Array(buf1)) throw new ERR_INVALID_ARG_TYPE('buf1', ['Buffer', 'Uint8Array'], buf1);
  if (!isUint8Array(buf2)) throw new ERR_INVALID_ARG_TYPE('buf2', ['Buffer', 'Uint8Array'], buf2);
  return buf1 === buf2 ? 0 : sys.compare(buf1, buf2);
};
Buffer.isEncoding = function isEncoding(encoding) { return typeof encoding === 'string' && encoding.length !== 0 && normalizeEncoding(encoding) !== undefined; };
Buffer.concat = function concat(list, length) {
  validateArray(list, 'list');
  if (list.length === 0) return new FastBuffer();
  // a view may lie about its length, so only the internal one is used
  if (length === undefined) { length = 0; for (let i = 0; i < list.length; i++) if (isUint8Array(list[i])) length += byteLengthOfU8.call(list[i]); } else {
    validateInteger(length, 'length', 0);
    for (let i = 0; i < list.length; i++) if (!isUint8Array(list[i])) throw new ERR_INVALID_ARG_TYPE(`list[${i}]`, ['Buffer', 'Uint8Array'], list[i]);
  }
  const buffer = Buffer.allocUnsafe(length);
  let pos = 0;
  for (let i = 0; i < list.length; i++) {
    const buf = list[i];
    if (!isUint8Array(buf)) throw new ERR_INVALID_ARG_TYPE(`list[${i}]`, ['Buffer', 'Uint8Array'], list[i]);
    const n = byteLengthOfU8.call(buf);
    if (pos + n > length) { TypedArrayProto.set.call(buffer, new Uint8Array(buf.buffer, buf.byteOffset, length - pos), pos); pos = length; break; }
    if (sys.copyBytes(buf, buffer, pos) === undefined) TypedArrayProto.set.call(buffer, buf, pos);
    pos += n;
  }
  if (pos < length) TypedArrayProto.fill.call(buffer, 0, pos, length);
  return buffer;
};
function byteLength(string, encoding) {
  if (typeof string !== 'string') {
    if (ArrayBuffer.isView(string) || isAnyArrayBuffer(string)) return string.byteLength;
    throw new ERR_INVALID_ARG_TYPE('string', ['string', 'Buffer', 'ArrayBuffer'], string);
  }
  if (string.length === 0) return 0;
  if (encoding === undefined || encoding === 'utf8') return sys.byteLength(string, 0);
  const enc = encoding ? knownEncoding(encoding) ?? 'utf8' : 'utf8';
  return sys.byteLength(string, encId[enc]);
}
Buffer.byteLength = byteLength;
Buffer.stringLength = function stringLength(value, encoding = 'utf8') {
  let bytes;
  if (isAnyArrayBuffer(value)) bytes = value.detached ? new Uint8Array() : new Uint8Array(value);
  else if (ArrayBuffer.isView(value) && !(sys.kindOf(value) === 'DataView')) bytes = value.buffer.detached ? new Uint8Array() : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  else throw new ERR_INVALID_ARG_TYPE('input', ['ArrayBuffer', 'Buffer', 'TypedArray'], value);
  validateString(encoding, 'encoding');
  const enc = knownEncoding(encoding);
  if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  const n = bytes.length;
  switch (enc) {
    case 'latin1': case 'ascii': return n;
    case 'utf16le': return n >>> 1;
    case 'hex': return n * 2;
    case 'base64': return Math.ceil(n / 3) * 4;
    case 'base64url': return Math.ceil(n * 4 / 3);
    default: return sys.decode(bytes, encId.utf8, 0, n).length;
  }
};

// ---- the prototype, in Node's order

require('internal/buffer').addNumbers(Buffer.prototype);
const sliceWith = (id) => function(start, end) {
  const len = this.length;
  if (len === 0) return '';
  start = start === undefined ? 0 : checkIndex(start);
  end = end === undefined ? len : checkIndex(end);
  if (end > len && end > start) throw new ERR_OUT_OF_RANGE_INDEX();
  return decodePart(this, id, start, end);
};
const outside = (name) => new ERR_BUFFER_OUT_OF_BOUNDS(name);
/** Of these, only the first three refuse a length that is too great; the others are native code in Node and take what there is. */
const writeWith = (id) => (id <= encId.ascii ? function(string, offset, length) {
  const len = this.byteLength;
  offset = offset === undefined ? 0 : Number(offset);
  if (offset < 0 || offset > len) throw outside('offset');
  length = length === undefined ? len - offset : Number(length);
  if (length < 0 || length > len - offset) throw outside('length');
  if (typeof string !== 'string') throw noString();
  return sys.encodeInto(this, string, id, offset, length);
} : function(string, offset, length) {
  if (typeof string !== 'string') throw noString();
  const len = this.byteLength;
  offset = offset === undefined ? 0 : checkIndex(offset);
  if (offset > len) throw outside('offset');
  length = length === undefined ? len - offset : Math.min(checkIndex(length), len - offset);
  return length === 0 ? 0 : sys.encodeInto(this, string, id, offset, length);
});
const textNames = ['ascii', 'base64', 'base64url', 'latin1', 'hex', 'ucs2', 'utf8'];
for (const name of textNames) Buffer.prototype[`${name}Slice`] = sliceWith(encId[name] ?? encId.utf16le);
for (const name of textNames) Buffer.prototype[`${name}Write`] = writeWith(encId[name] ?? encId.utf16le);
for (const [name, src] of [['parent', 'buffer'], ['offset', 'byteOffset']]) {
  Object.defineProperty(Buffer.prototype, name, { __proto__: null, enumerable: true, get() { return this instanceof Buffer ? this[src] : undefined; } });
}

// ---- string conversion

function decodePart(bytes, id, start, end) {
  const len = bytes.length;
  start = start === undefined || start === 0 ? 0 : checkIndex(start);
  end = end === undefined || end === len ? len : checkIndex(end);
  if (end > len) end = len;
  if (end <= start) return '';
  // checked first: text that is too long would take gigabytes
  if (end - start > kStringMaxLength / 2 && decodedLength(id, end - start) > kStringMaxLength) throw tooLong();
  return toStr(sys.decode(bytes, id, start, end));
}
/** Units that so many bytes give, where that is certain; V8 refuses more bytes of UTF-8 than a string can have units. */
function decodedLength(id, n) {
  switch (id) {
    case encId.utf16le: return n >>> 1;
    case encId.hex: return n * 2;
    case encId.base64: return Math.ceil(n / 3) * 4;
    case encId.base64url: return Math.ceil(n * 4 / 3);
    default: return n;
  }
}
function checkIndex(v) {
  v = Math.trunc(+v) || 0;
  if (v < 0) throw new ERR_OUT_OF_RANGE_INDEX();
  return v;
}
class ERR_OUT_OF_RANGE_INDEX extends RangeError { constructor() { super('Index out of range'); this.code = 'ERR_OUT_OF_RANGE'; } }
function toStr(s) {
  if (s === undefined) throw Object.assign(new TypeError('argument must be a buffer'), { code: 'ERR_INVALID_ARG_TYPE' });
  if (s.length > kStringMaxLength) throw tooLong();
  return s;
}
const tooLong = () => genericNodeError(`Cannot create a string longer than 0x${kStringMaxLength.toString(16)} characters`, { code: 'ERR_STRING_TOO_LONG' });

Buffer.prototype.copy = function copy(target, targetStart, sourceStart, sourceEnd) {
  return sys.copyBytes(this, target, targetStart, sourceStart, sourceEnd) ?? copyImpl(this, target, targetStart, sourceStart, sourceEnd);
};
/** Whole numbers as they are, also those that are too great; others rounded down, or 0. */
function toInteger(n) {
  if (Number.isInteger(n)) return n;
  n = +n;
  return Math.abs(n) <= Number.MAX_SAFE_INTEGER ? Math.floor(n) : 0;
}
function copyImpl(source, target, targetStart, sourceStart, sourceEnd) {
  if (!ArrayBuffer.isView(source)) throw new ERR_INVALID_ARG_TYPE('source', ['Buffer', 'Uint8Array'], source);
  if (!ArrayBuffer.isView(target)) throw new ERR_INVALID_ARG_TYPE('target', ['Buffer', 'Uint8Array'], target);
  if (targetStart === undefined) targetStart = 0;
  else { targetStart = toInteger(targetStart); if (targetStart < 0) throw new ERR_OUT_OF_RANGE('targetStart', '>= 0', targetStart); }
  if (sourceStart === undefined) sourceStart = 0;
  else { sourceStart = toInteger(sourceStart); if (sourceStart < 0 || sourceStart > source.byteLength) throw new ERR_OUT_OF_RANGE('sourceStart', `>= 0 && <= ${source.byteLength}`, sourceStart); }
  if (sourceEnd === undefined) sourceEnd = source.byteLength;
  else { sourceEnd = toInteger(sourceEnd); if (sourceEnd < 0) throw new ERR_OUT_OF_RANGE('sourceEnd', '>= 0', sourceEnd); }
  if (targetStart >= target.byteLength || sourceStart >= sourceEnd) return 0;
  const n = Math.min(sourceEnd - sourceStart, target.byteLength - targetStart, source.byteLength - sourceStart);
  if (n <= 0 || sys.isImmutable(target)) return 0;
  new Uint8Array(target.buffer, target.byteOffset, target.byteLength).set(new Uint8Array(source.buffer, source.byteOffset + sourceStart, n), targetStart);
  return n;
}

Buffer.prototype.toString = function toString(encoding, start, end) {
  if (encoding === undefined && start === undefined && end === undefined) return decodePart(this, 0, 0, this.length);
  const len = this.length; // (asking for the real one takes longer than the work)
  if (start === undefined || start <= 0) start = 0;
  else if (start >= len) return '';
  else start = Math.trunc(start) || 0;
  if (end === undefined || end > len) end = len;
  else end = Math.trunc(end) || 0;
  if (end <= start) return '';
  const id = encoding === undefined ? 0 : encodingId(encoding);
  if (id === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  return decodePart(this, id, start, end);
};
Buffer.prototype.equals = function equals(otherBuffer) {
  if (!isUint8Array(otherBuffer)) throw new ERR_INVALID_ARG_TYPE('otherBuffer', ['Buffer', 'Uint8Array'], otherBuffer);
  if (this === otherBuffer) return true;
  return byteLengthOfU8.call(this) === byteLengthOfU8.call(otherBuffer) && sys.compare(this, otherBuffer) === 0;
};

let INSPECT_MAX_BYTES = 50;
Buffer.prototype[utilInspect.custom] = function inspect(recurseTimes, ctx) {
  const max = INSPECT_MAX_BYTES;
  const actualMax = Math.min(max, this.length);
  const remaining = this.length - max;
  let str = Buffer.prototype.hexSlice.call(this, 0, actualMax).replace(/(.{2})/g, '$1 ').trim();
  if (remaining > 0) str += ` ... ${remaining} more byte${remaining > 1 ? 's' : ''}`;
  if (ctx) {
    let extras = false;
    const obj = { __proto__: null };
    for (const key of getOwnNonIndexProperties(this, ctx.showHidden)) { extras = true; obj[key] = this[key]; }
    if (extras) {
      if (this.length !== 0) str += ', ';
      str += utilInspect(obj, { ...ctx, breakLength: Infinity, compact: true }).slice(27, -2);
    }
  }
  let constructorName = 'Buffer';
  try { const { name } = this.constructor; if (typeof name === 'string') constructorName = name; } catch { /* keep the default */ }
  return `<${constructorName} ${str}>`;
};
Buffer.prototype.inspect = Buffer.prototype[utilInspect.custom];

Buffer.prototype.compare = function compare(target, targetStart, targetEnd, sourceStart, sourceEnd) {
  if (!isUint8Array(target)) throw new ERR_INVALID_ARG_TYPE('target', ['Buffer', 'Uint8Array'], target);
  if (arguments.length === 1) return sys.compare(this, target);
  if (targetStart === undefined) targetStart = 0; else validateInteger(targetStart, 'targetStart', 0);
  if (targetEnd === undefined) targetEnd = target.length; else validateInteger(targetEnd, 'targetEnd', 0, target.length);
  if (sourceStart === undefined) sourceStart = 0; else validateInteger(sourceStart, 'sourceStart', 0);
  if (sourceEnd === undefined) sourceEnd = this.length; else validateInteger(sourceEnd, 'sourceEnd', 0, this.length);
  if (sourceStart >= sourceEnd) return targetStart >= targetEnd ? 0 : -1;
  if (targetStart >= targetEnd) return 1;
  return sys.compare(this.subarray(sourceStart, sourceEnd), target.subarray(targetStart, targetEnd));
};

// ---- searching

function bidirectionalIndexOf(buffer, val, byteOffset, end, encoding, dir) {
  // one byte, or a character that is one, in all of it
  if (byteOffset === undefined && end === undefined && isUint8Array(buffer)) {
    let byte = -1;
    if (typeof val === 'number') byte = val & 255;
    else if (encoding === undefined && typeof val === 'string' && val.length === 1) { const code = val.charCodeAt(0); if (code < 128) byte = code; }
    else if (encoding === undefined && typeof val === 'string' && val !== '' && buffer.length === byteLengthOfU8.call(buffer)) return sys.indexOf(buffer, val, 0, dir);
    if (byte !== -1) { const size = buffer.length; if (size === byteLengthOfU8.call(buffer)) return size === 0 ? -1 : sys.indexOf(buffer, byte, dir ? 0 : size - 1, dir); }
  }
  if (typeof end === 'string') { encoding = end; end = undefined; }
  validateBuffer(buffer);
  if (typeof byteOffset === 'string') { encoding = byteOffset; byteOffset = undefined; } else if (byteOffset > Number.MAX_SAFE_INTEGER) byteOffset = Number.MAX_SAFE_INTEGER;
  else if (byteOffset < Number.MIN_SAFE_INTEGER) byteOffset = Number.MIN_SAFE_INTEGER;
  byteOffset = +byteOffset;
  if (Number.isNaN(byteOffset)) byteOffset = dir ? 0 : (buffer.length || buffer.byteLength);
  byteOffset = Math.trunc(byteOffset);
  const size = buffer.length ?? buffer.byteLength;
  end = end === undefined ? size : Math.min(Math.max(Math.trunc(+end) || 0, 0), size);
  if (typeof val === 'number') return search(buffer, val & 255, 1, size, byteOffset, end, 1, dir);
  const enc = encoding === undefined ? 'utf8' : knownEncoding(encoding), unit = enc === 'utf16le' ? 2 : 1;
  if (typeof val === 'string') {
    if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
    const needle = enc === 'utf8' ? sys.encodeNew(bytesProto, val) : new Uint8Array(sys.encode(val, encId[enc]));
    // text in units of two bytes is looked for at even places only, from the next one on
    return search(buffer, needle, needle.length, size - size % unit, byteOffset, end, unit, dir, unit - 1);
  }
  if (isUint8Array(val)) return search(buffer, val, val.length, size, byteOffset, end, unit, dir);
  throw new ERR_INVALID_ARG_TYPE('value', ['number', 'string', 'Buffer', 'Uint8Array'], val);
}
/** Where `needle`, a byte or `n` of them, begins in the first `len` bytes: from `off` on, or before it when not `dir`, and it ends before `end`. (As IndexOfOffset() and GetIndexOfSearchRange() of node_buffer.cc) */
function search(buffer, needle, n, len, off, end, unit, dir, odd = 0) {
  end = Math.min(end, len);
  end -= end % unit;
  if (off < 0) { off += len; if (off < 0) off = dir || n === 0 ? 0 : -1; } else if (off + n > len) off = n === 0 ? len : dir ? -1 : len - 1;
  if (n === 0) return Math.min(off, end);
  if (off < 0 || end === 0 || n > end || n < unit) return -1;
  if (dir) { off += off & odd; if (off + n > end) return -1; }
  if (unit === 2) { off -= off & 1; if (n % 2) needle = TypedArrayProto.subarray.call(needle, 0, --n); }
  if (!dir) off = Math.min(off, end - n);
  if (end < buffer.byteLength) buffer = new Uint8Array(buffer.buffer, buffer.byteOffset, end);
  return sys.indexOf(buffer, needle, off, dir, unit);
}
Buffer.prototype.indexOf = function indexOf(value, byteOffset, end, encoding) { return bidirectionalIndexOf(this, value, byteOffset, end, encoding, true); };
Buffer.prototype.lastIndexOf = function lastIndexOf(value, byteOffset, end, encoding) { return bidirectionalIndexOf(this, value, byteOffset, end, encoding, false); };
Buffer.prototype.includes = function includes(value, byteOffset, end, encoding) { return bidirectionalIndexOf(this, value, byteOffset, end, encoding, true) !== -1; };

// ---- fill and write

Buffer.prototype.fill = function fill(value, offset, end, encoding) { return _fill(this, value, offset, end, encoding); };
function _fill(buf, value, offset, end, encoding) {
  let enc;
  if (typeof value === 'string') {
    if (offset === undefined || typeof offset === 'string') { encoding = offset; offset = 0; end = buf.length; } else if (typeof end === 'string') { encoding = end; end = buf.length; }
    enc = normalizeEncoding(encoding);
    if (enc === undefined) { validateString(encoding, 'encoding'); throw new ERR_UNKNOWN_ENCODING(encoding); }
    if (value.length === 0) value = 0;
    else if (value.length === 1) {
      const code = value.charCodeAt(0);
      if ((enc === 'utf8' && code < 128) || enc === 'latin1') value = code & 255;
    }
  }
  if (offset === undefined) { offset = 0; end = buf.length; } else {
    validateInteger(offset, 'offset', 0);
    if (end === undefined) end = buf.length; else validateInteger(end, 'end', 0, buf.length);
    if (offset >= end) return buf;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    const len = byteLengthOfU8.call(buf);
    if (end > len || offset > len) throw new ERR_BUFFER_OUT_OF_BOUNDS();
    return TypedArrayProto.fill.call(buf, value >>> 0 & 255, offset, end);
  }
  if (typeof value === 'string') {
    if (end > byteLengthOfU8.call(buf)) throw new ERR_BUFFER_OUT_OF_BOUNDS();
    if (!sys.fillBytes(buf, value, typeof encoding === 'string' ? encId[enc] : 0, offset, end)) throw new ERR_INVALID_ARG_VALUE('value', value);
    return buf;
  }
  if (ArrayBuffer.isView(value)) {
    if (!isUint8Array(value)) value = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (value.length === 0) throw new ERR_INVALID_ARG_VALUE('value', value);
    if (end > byteLengthOfU8.call(buf)) throw new ERR_BUFFER_OUT_OF_BOUNDS();
    // (this is native code in Node, which writes to an immutable ArrayBuffer as to any other)
    sys.fillBytes(buf, value, 0, offset, end);
    return buf;
  }
  return TypedArrayProto.fill.call(buf, (+value >>> 0) & 255, offset, end);
}

Buffer.prototype.write = function write(string, offset, length, encoding) {
  const len = this.length;
  if (offset === undefined) return this.utf8Write(string, 0, len);
  if (length === undefined && typeof offset === 'string') { encoding = offset; length = len; offset = 0; } else {
    validateInteger(offset, 'offset', 0, len);
    const remaining = len - offset;
    if (length === undefined) length = remaining;
    else if (typeof length === 'string') { encoding = length; length = remaining; } else {
      validateInteger(length, 'length', 0, len);
      if (length > remaining) length = remaining;
    }
  }
  if (!encoding) return this.utf8Write(string, offset, length);
  const enc = knownEncoding(encoding);
  if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  if (typeof string !== 'string') throw noString();
  return sys.encodeInto(this, string, encId[enc], offset, length);
};
Buffer.prototype.toJSON = function toJSON() {
  const len = lengthOfTyped.call(this), data = new Array(len);
  for (let i = 0; i < len; ++i) data[i] = this[i];
  return { type: 'Buffer', data };
};
function adjustOffset(offset, length) {
  offset = Math.trunc(offset);
  if (offset === 0 || Number.isNaN(offset)) return 0;
  if (offset < 0) { offset += length; return offset > 0 ? offset : 0; }
  return offset < length ? offset : length;
}
Buffer.prototype.subarray = function subarray(start, end) {
  const part = sys.sliceBytes(bytesProto, this, start, end);
  if (part !== undefined) return part;
  const len = lengthOfTyped.call(this);
  start = adjustOffset(start, len);
  end = end !== undefined ? adjustOffset(end, len) : len;
  return new FastBuffer(this.buffer, this.byteOffset + start, end > start ? end - start : 0);
};
Buffer.prototype.slice = function slice(start, end) { return this.subarray(start, end); };
function swapper(size) {
  return function() {
    const len = lengthOfTyped.call(this);
    if (len % size !== 0) throw new ERR_INVALID_BUFFER_SIZE(`${size * 8}-bits`);
    if (len > (size === 8 ? 40 : 32) && sys.swap(this, size)) return this; // (from there on it is native code in Node, too)
    for (let i = 0; i < len; i += size) for (let a = i, b = i + size - 1; a < b; a++, b--) { const t = this[a]; this[a] = this[b]; this[b] = t; }
    return this;
  };
}
for (const s of [2, 4, 8]) { Buffer.prototype[`swap${s * 8}`] = swapper(s); Object.defineProperty(Buffer.prototype[`swap${s * 8}`], 'name', { value: `swap${s * 8}` }); }
Buffer.prototype.toLocaleString = Buffer.prototype.toString;

// ---- base64 globals

const noString = () => Object.assign(new TypeError('argument must be a string'), { code: 'ERR_INVALID_ARG_TYPE' });
function lazyInvalidChar() { const E = require('internal/domexception'); return new E('Invalid character', 'InvalidCharacterError'); }
function btoa(input) {
  if (arguments.length === 0) throw new ERR_MISSING_ARGS('input');
  const s = `${input}`;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 255) throw lazyInvalidChar();
  return Buffer.from(s, 'latin1').toString('base64');
}
function atob(input) {
  if (arguments.length === 0) throw new ERR_MISSING_ARGS('input');
  const s = `${input}`.replace(/[\t\n\f\r ]+/g, ''), pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const size = s.length - pad, over = size % 4;
  if (/[^A-Za-z0-9+/]/.test(pad ? s.slice(0, size) : s)) throw lazyInvalidChar();
  if (over === 1) { const E = require('internal/domexception'); throw new E('The string to be decoded is not correctly encoded.', 'InvalidCharacterError'); }
  if (pad > 0 && over + pad !== 4) throw lazyInvalidChar();
  return Buffer.from(s, 'base64').latin1Slice();
}

const bytesOf = (input, name = 'input') => {
  if (isAnyArrayBuffer(input) || ArrayBuffer.isView(input)) {
    const ab = isAnyArrayBuffer(input) ? input : input.buffer;
    if (ab.detached) return new Uint8Array(0);
    return ArrayBuffer.isView(input) ? new Uint8Array(ab, input.byteOffset, input.byteLength) : new Uint8Array(ab);
  }
  throw new ERR_INVALID_ARG_TYPE(name, ['ArrayBuffer', 'Buffer', 'TypedArray'], input);
};
const notView = (input) => { if (ArrayBuffer.isView(input) && typedArrayTag.call(input) === undefined) throw new ERR_INVALID_ARG_TYPE('input', ['ArrayBuffer', 'Buffer', 'TypedArray'], input); return bytesOf(input); };
const isUtf8 = function isUtf8(input) { return sys.isUtf8(notView(input)); };
const isAscii = function isAscii(input) { const b = notView(input); for (let i = 0; i < b.length; i++) if (b[i] > 127) return false; return true; };
const isLatin1 = function isLatin1(input) {
  validateString(input, 'input');
  for (let i = 0; i < input.length; i++) if (input.charCodeAt(i) > 255) return false;
  return true;
};
const questionMark = (c) => (/\p{DI}/u.test(c) ? '' : '?');
function transcode(source, fromEncoding, toEncoding) {
  if (!isUint8Array(source)) throw new ERR_INVALID_ARG_TYPE('source', ['Buffer', 'Uint8Array'], source);
  if (source.length === 0) return Buffer.alloc(0);
  const ok = { utf8: 1, ucs2: 1, utf16le: 1, latin1: 1, binary: 1, ascii: 1 };
  const from = normalizeEncoding(fromEncoding), to = normalizeEncoding(toEncoding);
  if (!ok[from] || !ok[to]) throw genericNodeError(`Unable to transcode Buffer [U_ILLEGAL_ARGUMENT_ERROR]`, { code: 'U_ILLEGAL_ARGUMENT_ERROR', errno: 1 });
  const wide = from === 'utf16le' || from === 'ucs2', toWide = to === 'utf16le' || to === 'ucs2';
  let s = Buffer.prototype.toString.call(source, from === 'ascii' ? 'latin1' : from);
  // half a unit at the end; with half a pair before it, both are one mistake
  if (wide && toWide && source.length % 2 && !(s.charCodeAt(s.length - 1) >> 10 === 0x36)) s += '\ufffd';
  // between UTF-8 and UTF-16 nothing damaged gets through; elsewhere it becomes a question mark, or U+FFFD
  if (wide && to === 'utf8' ? s === '' || !s.isWellFormed() : from === 'utf8' && toWide && !sys.isUtf8(source)) throw genericNodeError('Unable to transcode Buffer [U_INVALID_CHAR_FOUND]', { code: 'U_INVALID_CHAR_FOUND', errno: 10 });
  if (from === 'ascii' && !toWide) s = s.replace(/[^\x00-\x7f]/g, '\ufffd');
  // (what nobody sees leaves no question mark: a soft hyphen, joiners)
  if (to === 'ascii') s = s.replace(/[^\x00-\x7f]/gu, questionMark);
  if (to === 'latin1') s = s.replace(/[^\x00-\xff]/gu, questionMark);
  if (toWide) s = s.toWellFormed();
  const b = sized(Buffer.byteLength(s, to)); // (like that of Buffer.of)
  b.write(s, to);
  return b;
}

const constants = Object.defineProperties({}, {
  MAX_LENGTH: { __proto__: null, value: kMaxLength, writable: false, enumerable: true },
  MAX_STRING_LENGTH: { __proto__: null, value: kStringMaxLength, writable: false, enumerable: true },
});
module.exports = { Buffer, transcode, isUtf8, isAscii, isLatin1, kMaxLength, kStringMaxLength, btoa, atob };
void SlowBuffer; void deprecate; void kEmptyObject;
Object.defineProperties(module.exports, {
  constants: { __proto__: null, configurable: false, enumerable: true, value: constants },
  INSPECT_MAX_BYTES: {
    __proto__: null, configurable: true, enumerable: true, get() { return INSPECT_MAX_BYTES; },
    set(val) { validateNumber(val, 'INSPECT_MAX_BYTES', 0); INSPECT_MAX_BYTES = val; },
  },
});
defineLazyProperties(module.exports, 'internal/blob', ['Blob', 'resolveObjectURL', 'File']);
