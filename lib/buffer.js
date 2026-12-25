'use strict';
const { codes: { ERR_BUFFER_OUT_OF_BOUNDS, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_BUFFER_SIZE, ERR_MISSING_ARGS, ERR_OUT_OF_RANGE, ERR_UNKNOWN_ENCODING, ERR_INVALID_STATE }, genericNodeError } = require('internal/errors');
const { validateArray, validateBuffer, validateInteger, validateNumber, validateString } = require('internal/validators');
const { inspect: utilInspect, getOwnNonIndexProperties } = require('internal/inspect');
const { markAsUntransferable } = require('internal/worker/js_transferable');
const { normalizeEncoding, kEmptyObject, defineLazyProperties, deprecate } = require('internal/util');

const kMaxLength = 2 ** 53 - 1;
const kStringMaxLength = 2 ** 29 - 24;
const encId = { __proto__: null, utf8: 0, latin1: 1, ascii: 2, utf16le: 3, hex: 4, base64: 5, base64url: 6 };

const TypedArrayProto = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayTag = Object.getOwnPropertyDescriptor(TypedArrayProto, Symbol.toStringTag).get;
const byteLengthOfU8 = Object.getOwnPropertyDescriptor(TypedArrayProto, 'byteLength').get;
const isUint8Array = (v) => typedArrayTag.call(v) === 'Uint8Array';
const isAnyArrayBuffer = (v) => { const k = typeof v === 'object' && v !== null ? sys.kindOf(v) : ''; return k === 'ArrayBuffer' || k === 'SharedArrayBuffer'; };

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
    const site = sys.callSites(3).slice(16, 24);
    if (/[\\/]node_modules[\\/]/.test(String(site[3]))) return;
  }
  warned = true;
  process.emitWarning('Buffer() is deprecated due to security and usability issues. Please use the Buffer.alloc(), Buffer.allocUnsafe(), or Buffer.from() methods instead.', 'DeprecationWarning', 'DEP0005', Buffer);
}
Object.defineProperty(Buffer, Symbol.species, { __proto__: null, configurable: true, enumerable: false, get() { return FastBuffer; } });
FastBuffer.prototype.constructor = Buffer;
Buffer.prototype = FastBuffer.prototype;
Object.setPrototypeOf(Buffer, Uint8Array);

// ---- pool

Buffer.poolSize = 64 * 1024;
const kPoolAlignment = 64, kMaxAlignment = 2 ** 30;
let poolSize, poolOffset, poolStart, allocPool; // offsets count from where the pool starts in its ArrayBuffer
function createPool() {
  poolSize = Buffer.poolSize;
  const pool = aligned(poolSize, kPoolAlignment);
  allocPool = pool.buffer;
  poolStart = pool.byteOffset;
  markAsUntransferable(allocPool); // or transferring one buffer would empty the others
  poolOffset = 0;
}
/** Room that aligning needs: a multiple of 8, so that other typed arrays fit what follows. */
const paddingOf = (alignment) => Math.max(alignment, 8);
/** A buffer whose memory starts at a multiple of `alignment`. */
function aligned(size, alignment) {
  const buffer = new ArrayBuffer(size + paddingOf(alignment)), over = Number(sys.ffiAddress(buffer) & BigInt(alignment - 1));
  return new FastBuffer(buffer, over === 0 ? 0 : alignment - over, size);
}
createPool();
function allocate(size) {
  if (size <= 0) return new FastBuffer();
  if (size < (Buffer.poolSize >>> 1)) {
    if (size > poolSize - poolOffset) createPool();
    return fromPool(size);
  }
  return new FastBuffer(size);
}
function fromPool(size) {
  const b = new FastBuffer(allocPool, poolStart + poolOffset, size);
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
function sized(size) { return new FastBuffer(size); }
Buffer.alloc = function alloc(size, fill, encoding) {
  validSize(size);
  if (fill !== undefined && fill !== 0 && size > 0) return _fill(sized(size), fill, 0, size, encoding);
  return sized(size);
};
Buffer.allocUnsafe = function allocUnsafe(size, alignment) {
  validSize(size);
  if (alignment === undefined) return allocate(size);
  validateAlignment(size, alignment);
  return allocateAligned(size, alignment);
};
Buffer.allocUnsafeSlow = function allocUnsafeSlow(size, alignment) {
  validSize(size);
  if (alignment === undefined) return sized(size);
  validateAlignment(size, alignment);
  return aligned(size, alignment);
};
function SlowBuffer(size) { validSize(size); return sized(size); }
Object.setPrototypeOf(SlowBuffer.prototype, Uint8Array.prototype);
Object.setPrototypeOf(SlowBuffer, Uint8Array);

// ---- from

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
function fromString(string, encoding) {
  let enc = 'utf8';
  if (typeof encoding === 'string' && encoding.length > 0) {
    enc = normalizeEncoding(encoding);
    if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  }
  if (string.length === 0) return new FastBuffer();
  const n = sys.encodeAt(string, encId[enc], allocPool, poolStart + poolOffset, Buffer.poolSize >>> 1);
  if (n > 0) {
    return fromPool(n);
  }
  const ab = sys.encode(string, encId[enc]);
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
  return new FastBuffer(obj, byteOffset, length);
}
function fromArrayLike(obj) {
  if (obj.length <= 0) return new FastBuffer();
  const b = allocate(obj.length);
  TypedArrayProto.set.call(b, obj, 0);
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
Buffer.of = function of(...items) {
  const b = allocate(items.length);
  for (let k = 0; k < items.length; k++) b[k] = items[k];
  return b;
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

Buffer.isBuffer = function isBuffer(b) { return b instanceof Buffer; };
Buffer.isEncoding = function isEncoding(encoding) { return typeof encoding === 'string' && encoding.length !== 0 && normalizeEncoding(encoding) !== undefined; };
Buffer.compare = function compare(buf1, buf2) {
  if (!isUint8Array(buf1)) throw new ERR_INVALID_ARG_TYPE('buf1', ['Buffer', 'Uint8Array'], buf1);
  if (!isUint8Array(buf2)) throw new ERR_INVALID_ARG_TYPE('buf2', ['Buffer', 'Uint8Array'], buf2);
  return buf1 === buf2 ? 0 : sys.compare(buf1, buf2);
};
Buffer.concat = function concat(list, length) {
  validateArray(list, 'list');
  if (list.length === 0) return new FastBuffer();
  // a view may lie about its length, so only the internal one is used
  if (length === undefined) { length = 0; for (let i = 0; i < list.length; i++) if (isUint8Array(list[i])) length += byteLengthOfU8.call(list[i]); } else validateInteger(length, 'length', 0);
  const buffer = Buffer.allocUnsafe(length);
  let pos = 0;
  for (let i = 0; i < list.length; i++) {
    const buf = list[i];
    if (!isUint8Array(buf)) throw new ERR_INVALID_ARG_TYPE(`list[${i}]`, ['Buffer', 'Uint8Array'], list[i]);
    const n = byteLengthOfU8.call(buf);
    if (pos + n > length) { TypedArrayProto.set.call(buffer, new Uint8Array(buf.buffer, buf.byteOffset, length - pos), pos); pos = length; break; }
    TypedArrayProto.set.call(buffer, buf, pos);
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
  const enc = encoding ? normalizeEncoding(encoding) ?? 'utf8' : 'utf8';
  return sys.byteLength(string, encId[enc]);
}
Buffer.byteLength = byteLength;
Buffer.stringLength = function stringLength(value, encoding) {
  let bytes;
  if (isAnyArrayBuffer(value)) bytes = value.detached ? new Uint8Array() : new Uint8Array(value);
  else if (ArrayBuffer.isView(value) && !(sys.kindOf(value) === 'DataView')) bytes = value.buffer.detached ? new Uint8Array() : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  else throw new ERR_INVALID_ARG_TYPE('value', ['Buffer', 'TypedArray', 'ArrayBuffer'], value);
  let enc = 'utf8';
  if (encoding !== undefined) {
    validateString(encoding, 'encoding');
    enc = normalizeEncoding(encoding);
    if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  }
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

for (const [name, src] of [['parent', 'buffer'], ['offset', 'byteOffset']]) {
  Object.defineProperty(Buffer.prototype, name, { __proto__: null, enumerable: true, get() { return this instanceof Buffer ? this[src] : undefined; } });
}

// ---- string conversion

const sliceWith = (id) => function(start, end) {
  const len = this.length;
  start = start === undefined || start === 0 ? 0 : checkIndex(start);
  end = end === undefined || end === len ? len : checkIndex(end);
  if (end > len) end = len;
  return end <= start ? '' : toStr(sys.decode(this, id, start, end));
};
function checkIndex(v) {
  v = Math.trunc(+v) || 0;
  if (v < 0) throw new ERR_OUT_OF_RANGE_INDEX();
  return v;
}
class ERR_OUT_OF_RANGE_INDEX extends RangeError { constructor() { super('Index out of range'); this.code = 'ERR_OUT_OF_RANGE'; } }
function toStr(s) {
  if (s.length > kStringMaxLength) throw tooLong();
  return s;
}
const tooLong = () => genericNodeError(`Cannot create a string longer than 0x${kStringMaxLength.toString(16)} characters`, { code: 'ERR_STRING_TOO_LONG' });

function writeWith(enc) {
  const id = encId[enc];
  return function(string, offset = 0, length) {
    if (typeof string !== 'string') throw new ERR_INVALID_ARG_TYPE('argument', 'string', string);
    offset = +offset;
    length = length === undefined ? this.byteLength - offset : +length;
    if (offset < 0 || offset > this.byteLength) throw new ERR_BUFFER_OUT_OF_BOUNDS('offset');
    if (length < 0 || length > this.byteLength - offset) throw new ERR_BUFFER_OUT_OF_BOUNDS('length');
    return sys.encodeInto(this, string, id, offset, length);
  };
}
for (const enc of Object.keys(encId)) {
  const name = enc === 'utf16le' ? 'ucs2' : enc;
  Buffer.prototype[`${name}Slice`] = sliceWith(encId[enc]);
  Buffer.prototype[`${name}Write`] = writeWith(enc);
}

Buffer.prototype.copy = function copy(target, targetStart, sourceStart, sourceEnd) { return copyImpl(this, target, targetStart, sourceStart, sourceEnd); };
function toInteger(n, defaultVal) {
  n = +n;
  return !Number.isNaN(n) && n >= Number.MIN_SAFE_INTEGER && n <= Number.MAX_SAFE_INTEGER ? Math.trunc(n) : defaultVal;
}
function copyImpl(source, target, targetStart, sourceStart, sourceEnd) {
  if (!ArrayBuffer.isView(source)) throw new ERR_INVALID_ARG_TYPE('source', ['Buffer', 'Uint8Array'], source);
  if (!ArrayBuffer.isView(target)) throw new ERR_INVALID_ARG_TYPE('target', ['Buffer', 'Uint8Array'], target);
  if (targetStart === undefined) targetStart = 0;
  else { targetStart = toInteger(targetStart, 0); if (targetStart < 0) throw new ERR_OUT_OF_RANGE('targetStart', '>= 0', targetStart); }
  if (sourceStart === undefined) sourceStart = 0;
  else { sourceStart = toInteger(sourceStart, 0); if (sourceStart < 0 || sourceStart > source.byteLength) throw new ERR_OUT_OF_RANGE('sourceStart', `>= 0 && <= ${source.byteLength}`, sourceStart); }
  if (sourceEnd === undefined) sourceEnd = source.byteLength;
  else { sourceEnd = toInteger(sourceEnd, 0); if (sourceEnd < 0) throw new ERR_OUT_OF_RANGE('sourceEnd', '>= 0', sourceEnd); }
  if (targetStart >= target.byteLength || sourceStart >= sourceEnd) return 0;
  const n = Math.min(sourceEnd - sourceStart, target.byteLength - targetStart, source.byteLength - sourceStart);
  if (n <= 0) return 0;
  new Uint8Array(target.buffer, target.byteOffset, target.byteLength).set(new Uint8Array(source.buffer, source.byteOffset + sourceStart, n), targetStart);
  return n;
}

Buffer.prototype.toString = function toString(encoding, start, end) {
  if (encoding === undefined && start === undefined && end === undefined) return Buffer.prototype.utf8Slice.call(this, 0, this.length);
  const len = this.length;
  if (start <= 0) start = 0;
  else if (start >= len) return '';
  else start = Math.trunc(start) || 0;
  if (end === undefined || end > len) end = len;
  else end = Math.trunc(end) || 0;
  if (end <= start) return '';
  if (encoding === undefined) return Buffer.prototype.utf8Slice.call(this, start, end);
  const enc = normalizeEncoding(encoding === null ? 'null' : encoding);
  if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  return Buffer.prototype[`${enc === 'utf16le' ? 'ucs2' : enc}Slice`].call(this, start, end);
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
  if (typeof end === 'string') { encoding = end; end = undefined; }
  validateBuffer(buffer);
  if (typeof byteOffset === 'string') { encoding = byteOffset; byteOffset = undefined; } else if (byteOffset > 0x7fffffff) byteOffset = 0x7fffffff;
  else if (byteOffset < -0x80000000) byteOffset = -0x80000000;
  byteOffset = +byteOffset;
  if (Number.isNaN(byteOffset)) byteOffset = dir ? 0 : (buffer.length || buffer.byteLength);
  byteOffset = Math.trunc(byteOffset);
  const size = buffer.length ?? buffer.byteLength;
  if (end !== undefined) {
    end = Math.min(Math.max(Math.trunc(+end) || 0, 0), size);
    if (byteOffset < 0) { byteOffset += size; if (byteOffset < 0) { if (dir) byteOffset = 0; else return -1; } }
    if (dir && byteOffset > end) byteOffset = end;
    if (end < size) buffer = new Uint8Array(buffer.buffer, buffer.byteOffset, end);
  }
  if (typeof val === 'number') return dir ? TypedArrayProto.indexOf.call(buffer, val >>> 0 & 255, clampOff(buffer, byteOffset)) : lastByte(buffer, val & 255, byteOffset);
  let enc = 'utf8';
  if (encoding !== undefined) enc = normalizeEncoding(encoding);
  if (typeof val === 'string') {
    if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
    return search(buffer, new Uint8Array(sys.encode(val, encId[enc])), byteOffset, enc, dir);
  }
  if (isUint8Array(val)) return search(buffer, val, byteOffset, enc, dir);
  throw new ERR_INVALID_ARG_TYPE('value', ['number', 'string', 'Buffer', 'Uint8Array'], val);
}
const clampOff = (b, o) => (o < 0 ? Math.max(0, b.length + o) : o);
function lastByte(b, v, off) {
  if (off < 0) off += b.length;
  if (off < 0) return -1;
  return TypedArrayProto.lastIndexOf.call(b, v, Math.min(off, b.length - 1));
}
function search(buffer, needle, off, enc, dir) {
  const len = buffer.length, n = needle.length;
  if (off < 0) { off += len; if (off < 0) { if (dir) off = 0; else return -1; } }
  if (off > len) { if (dir) return n === 0 ? len : -1; off = len; }
  if (n === 0) return off;
  if (len === 0 || n > len) return -1;
  if (enc === 'utf16le' && (n < 2 || len < 2)) return -1;
  if (dir) { if (off + n > len) return -1; } else if (off + n > len) off = len - n;
  if (enc !== 'utf16le') return sys.indexOf(buffer, needle, off, dir, 1);
  return sys.indexOf(buffer, needle, dir ? off + (off & 1) : off - (off & 1), dir, 2);
}
Buffer.prototype.lastIndexOf = function lastIndexOf(value, byteOffset, end, encoding) { return bidirectionalIndexOf(this, value, byteOffset, end, encoding, false); };
Buffer.prototype.indexOf = function indexOf(value, byteOffset, end, encoding) { return bidirectionalIndexOf(this, value, byteOffset, end, encoding, true); };
Buffer.prototype.includes = function includes(value, byteOffset, end, encoding) { return bidirectionalIndexOf(this, value, byteOffset, end, encoding, true) !== -1; };

// ---- fill and write

Buffer.prototype.fill = function fill(value, offset, end, encoding) { return _fill(this, value, offset, end, encoding); };
function _fill(buf, value, offset, end, encoding) {
  if (typeof value === 'string') {
    if (offset === undefined || typeof offset === 'string') { encoding = offset; offset = 0; end = buf.length; } else if (typeof end === 'string') { encoding = end; end = buf.length; }
    const enc = normalizeEncoding(encoding);
    if (enc === undefined) { validateString(encoding, 'encoding'); throw new ERR_UNKNOWN_ENCODING(encoding); }
    if (value.length === 0) value = 0;
    else if (value.length === 1) {
      const code = value.charCodeAt(0);
      if ((enc === 'utf8' && code < 128) || enc === 'latin1') value = code & 255;
    }
    if (typeof value === 'string') {
      const bytes = new Uint8Array(sys.encode(value, encId[enc]));
      if (bytes.length === 0) throw new ERR_INVALID_ARG_VALUE('value', value);
      value = bytes;
    }
  }
  if (offset === undefined) { offset = 0; end = buf.length; } else {
    validateNumber(offset, 'offset', 0);
    if (end === undefined) end = buf.length; else validateNumber(end, 'end', 0, buf.length);
    if (offset >= end) return buf;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    const len = byteLengthOfU8.call(buf);
    if (end > len || offset > len) throw new ERR_BUFFER_OUT_OF_BOUNDS();
    return TypedArrayProto.fill.call(buf, value >>> 0 & 255, offset, end);
  }
  if (ArrayBuffer.isView(value)) {
    if (!isUint8Array(value)) value = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (value.length === 0) throw new ERR_INVALID_ARG_VALUE('value', value);
    offset = Math.trunc(offset); end = Math.trunc(end);
    if (end > byteLengthOfU8.call(buf)) throw new ERR_BUFFER_OUT_OF_BOUNDS();
    const total = end - offset;
    let done = Math.min(value.length, total);
    TypedArrayProto.set.call(buf, TypedArrayProto.subarray.call(value, 0, done), offset);
    while (done < total) { const n = Math.min(done, total - done); TypedArrayProto.copyWithin.call(buf, offset + done, offset, offset + n); done += n; }
    return buf;
  }
  return TypedArrayProto.fill.call(buf, (value >>> 0) & 255, offset, end);
}

Buffer.prototype.write = function write(string, offset, length, encoding) {
  if (typeof string !== 'string') throw new ERR_INVALID_ARG_TYPE('argument', 'string', string);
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
  const enc = normalizeEncoding(encoding);
  if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  return sys.encodeInto(this, string, encId[enc], offset, length);
};
Buffer.prototype.toJSON = function toJSON() {
  const data = new Array(this.length);
  for (let i = 0; i < this.length; ++i) data[i] = this[i];
  return { type: 'Buffer', data };
};
function adjustOffset(offset, length) {
  offset = Math.trunc(offset);
  if (offset === 0 || Number.isNaN(offset)) return 0;
  if (offset < 0) { offset += length; return offset > 0 ? offset : 0; }
  return offset < length ? offset : length;
}
Buffer.prototype.subarray = function subarray(start, end) {
  const len = this.length;
  start = adjustOffset(start, len);
  end = end !== undefined ? adjustOffset(end, len) : len;
  return new FastBuffer(this.buffer, this.byteOffset + start, end > start ? end - start : 0);
};
Buffer.prototype.slice = function slice(start, end) { return this.subarray(start, end); };
function swapper(size) {
  return function() {
    const len = this.length;
    if (len % size !== 0) throw new ERR_INVALID_BUFFER_SIZE(`${size * 8}-bits`);
    for (let i = 0; i < len; i += size) for (let a = i, b = i + size - 1; a < b; a++, b--) { const t = this[a]; this[a] = this[b]; this[b] = t; }
    return this;
  };
}
for (const s of [2, 4, 8]) { Buffer.prototype[`swap${s * 8}`] = swapper(s); Object.defineProperty(Buffer.prototype[`swap${s * 8}`], 'name', { value: `swap${s * 8}` }); }
Buffer.prototype.toLocaleString = Buffer.prototype.toString;

// ---- numbers

function boundsError(value, length, type) {
  if (Math.floor(value) !== value) { validateNumber(value, type); throw new ERR_OUT_OF_RANGE(type || 'offset', 'an integer', value); }
  if (length < 0) throw new ERR_BUFFER_OUT_OF_BOUNDS();
  throw new ERR_OUT_OF_RANGE(type || 'offset', `>= ${type ? 1 : 0} and <= ${length}`, value);
}
function checkOffset(buf, offset, size) {
  validateNumber(offset, 'offset');
  if (buf[offset] === undefined || buf[offset + size - 1] === undefined) boundsError(offset, buf.length - size);
}
function checkByteLength(byteLength) {
  if (byteLength === undefined) throw new ERR_INVALID_ARG_TYPE('byteLength', 'number', byteLength);
  if (!(Number.isInteger(byteLength) && byteLength >= 1 && byteLength <= 6)) boundsError(byteLength, 6, 'byteLength');
}
function readUInt(buf, offset, size, little) {
  let v = 0;
  if (little) for (let i = size - 1; i >= 0; i--) v = v * 256 + buf[offset + i];
  else for (let i = 0; i < size; i++) v = v * 256 + buf[offset + i];
  return v;
}
const readInt = (buf, offset, size, little) => { const v = readUInt(buf, offset, size, little); return v >= 2 ** (size * 8 - 1) ? v - 2 ** (size * 8) : v; };
function checkInt(value, min, max, buf, offset, byteLength) {
  if (value > max || value < min) {
    const n = typeof min === 'bigint' ? 'n' : '';
    let range;
    if (byteLength > 4) {
      if (min === 0 || min === 0n) range = `>= 0${n} and < 2${n} ** ${byteLength * 8}${n}`;
      else range = `>= -(2${n} ** ${byteLength * 8 - 1}${n}) and < 2${n} ** ${byteLength * 8 - 1}${n}`;
    } else range = `>= ${min}${n} and <= ${max}${n}`;
    throw new ERR_OUT_OF_RANGE('value', range, value);
  }
  checkOffset(buf, offset, byteLength);
}
function writeUInt(buf, value, offset, size, little) {
  for (let i = 0; i < size; i++) { buf[little ? offset + i : offset + size - 1 - i] = value % 256; value = Math.floor(value / 256); }
  return offset + size;
}
// Kinds of numbers for sys.readNumber and writeNumber; these two plus the size for integers.
const unsignedKind = 100, signedKind = 200, kFloat32 = 10, kFloat64 = 11, kBigInt64 = 7, kBigUInt64 = 8;
const P = Buffer.prototype;
const def = (name, fn) => { Object.defineProperty(fn, 'name', { value: name }); P[name] = fn; };
for (const [endian, little] of [['LE', true], ['BE', false]]) {
  for (const size of [2, 4]) {
    const bits = size * 8;
    const max = 2 ** bits - 1, signedMin = -(2 ** (bits - 1)), signedMax = 2 ** (bits - 1) - 1;
    const uint = unsignedKind + size, int = signedKind + size;
    def(`readUInt${bits}${endian}`, function(offset = 0) {
      const v = sys.readNumber(this, offset, uint, little);
      if (v !== undefined) return v;
      checkOffset(this, offset, size);
      return readUInt(this, offset, size, little);
    });
    def(`readInt${bits}${endian}`, function(offset = 0) {
      const v = sys.readNumber(this, offset, int, little);
      if (v !== undefined) return v;
      checkOffset(this, offset, size);
      return readInt(this, offset, size, little);
    });
    def(`writeUInt${bits}${endian}`, function(value, offset = 0) {
      value = +value;
      if (value >= 0 && value <= max && sys.writeNumber(this, offset, uint, little, value)) return offset + size;
      checkInt(value, 0, max, this, offset, size);
      return writeUInt(this, value, offset, size, little);
    });
    def(`writeInt${bits}${endian}`, function(value, offset = 0) {
      value = +value;
      if (value >= signedMin && value <= signedMax && sys.writeNumber(this, offset, int, little, value)) return offset + size;
      checkInt(value, signedMin, signedMax, this, offset, size);
      value = Math.trunc(value);
      return writeUInt(this, value < 0 ? value + 2 ** bits : value, offset, size, little);
    });
  }
  def(`readUInt${endian}`, function(offset, byteLength) {
    if (offset === undefined) throw new ERR_INVALID_ARG_TYPE('offset', 'number', offset);
    checkByteLength(byteLength); checkOffset(this, offset, byteLength);
    return readUInt(this, offset, byteLength, little);
  });
  def(`readInt${endian}`, function(offset, byteLength) {
    if (offset === undefined) throw new ERR_INVALID_ARG_TYPE('offset', 'number', offset);
    checkByteLength(byteLength); checkOffset(this, offset, byteLength);
    return readInt(this, offset, byteLength, little);
  });
  def(`writeUInt${endian}`, function(value, offset, byteLength) {
    checkByteLength(byteLength);
    value = +value;
    checkInt(value, 0, 2 ** (8 * byteLength) - 1, this, offset, byteLength);
    return writeUInt(this, value, offset, byteLength, little);
  });
  def(`writeInt${endian}`, function(value, offset, byteLength) {
    checkByteLength(byteLength);
    value = +value;
    checkInt(value, -(2 ** (8 * byteLength - 1)), 2 ** (8 * byteLength - 1) - 1, this, offset, byteLength);
    value = Math.trunc(value);
    return writeUInt(this, value < 0 ? value + 2 ** (8 * byteLength) : value, offset, byteLength, little);
  });
  const view = (b, offset, size) => new DataView(b.buffer, b.byteOffset + offset, size);
  def(`readBigUInt64${endian}`, function(offset = 0) { const v = sys.readNumber(this, offset, kBigUInt64, little); if (v !== undefined) return v; checkOffset(this, offset, 8); return view(this, offset, 8).getBigUint64(0, little); });
  def(`readBigInt64${endian}`, function(offset = 0) { const v = sys.readNumber(this, offset, kBigInt64, little); if (v !== undefined) return v; checkOffset(this, offset, 8); return view(this, offset, 8).getBigInt64(0, little); });
  const big = (value) => { if (typeof value !== 'bigint') throw new ERR_INVALID_ARG_TYPE('value', 'bigint', value); };
  def(`writeBigUInt64${endian}`, function(value, offset = 0) { big(value); checkInt(value, 0n, 0xffffffffffffffffn, this, offset, 8); view(this, offset, 8).setBigUint64(0, value, little); return offset + 8; });
  def(`writeBigInt64${endian}`, function(value, offset = 0) { big(value); checkInt(value, -0x8000000000000000n, 0x7fffffffffffffffn, this, offset, 8); view(this, offset, 8).setBigInt64(0, value, little); return offset + 8; });
  for (const [name, size, m, kind] of [['Float', 4, 'Float32', kFloat32], ['Double', 8, 'Float64', kFloat64]]) {
    def(`read${name}${endian}`, function(offset = 0) { const v = sys.readNumber(this, offset, kind, little); if (v !== undefined) return v; checkOffset(this, offset, size); return view(this, offset, size)[`get${m}`](0, little); });
    def(`write${name}${endian}`, function(value, offset = 0) { value = +value; if (sys.writeNumber(this, offset, kind, little, value)) return offset + size; checkOffset(this, offset, size); view(this, offset, size)[`set${m}`](0, value, little); return offset + size; });
  }
}
def('readUInt8', function(offset = 0) { checkOffset(this, offset, 1); return this[offset]; });
def('readInt8', function(offset = 0) { checkOffset(this, offset, 1); return (this[offset] << 24) >> 24; });
def('writeUInt8', function(value, offset = 0) { value = +value; validateNumber(offset, 'offset'); if (value > 255 || value < 0) throw new ERR_OUT_OF_RANGE('value', '>= 0 and <= 255', value); if (this[offset] === undefined) boundsError(offset, this.length - 1); this[offset] = value; return offset + 1; });
def('writeInt8', function(value, offset = 0) { value = +value; validateNumber(offset, 'offset'); if (value > 127 || value < -128) throw new ERR_OUT_OF_RANGE('value', '>= -128 and <= 127', value); if (this[offset] === undefined) boundsError(offset, this.length - 1); this[offset] = value; return offset + 1; });
for (const n of Object.keys(P)) if (/^(read|write)(Big)?UInt/.test(n)) P[n.replace('UInt', 'Uint')] = P[n];

// ---- base64 globals

function lazyInvalidChar() { const E = require('internal/domexception'); return new E('Invalid character', 'InvalidCharacterError'); }
function btoa(input) {
  if (arguments.length === 0) throw new ERR_MISSING_ARGS('input');
  const s = `${input}`;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 255) throw lazyInvalidChar();
  return Buffer.from(s, 'latin1').toString('base64');
}
function atob(input) {
  if (arguments.length === 0) throw new ERR_MISSING_ARGS('input');
  let s = `${input}`.replace(/[\t\n\f\r ]+/g, '');
  const bad = () => { const E = require('internal/domexception'); return new E('The string to be decoded is not correctly encoded.', 'InvalidCharacterError'); };
  if (s.length % 4 === 0) s = s.replace(/==?$/, '');
  if (s.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(s)) throw bad();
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
const isUtf8 = function isUtf8(input) { return sys.isUtf8(bytesOf(input)); };
const isAscii = function isAscii(input) { const b = bytesOf(input); for (let i = 0; i < b.length; i++) if (b[i] > 127) return false; return true; };
const isLatin1 = function isLatin1(input) {
  validateString(input, 'input');
  for (let i = 0; i < input.length; i++) if (input.charCodeAt(i) > 255) return false;
  return true;
};
function transcode(source, fromEncoding, toEncoding) {
  if (!isUint8Array(source)) throw new ERR_INVALID_ARG_TYPE('source', ['Buffer', 'Uint8Array'], source);
  if (source.length === 0) return Buffer.alloc(0);
  const ok = { utf8: 1, ucs2: 1, utf16le: 1, latin1: 1, binary: 1, ascii: 1 };
  const from = normalizeEncoding(fromEncoding), to = normalizeEncoding(toEncoding);
  if (!ok[from] || !ok[to]) throw genericNodeError(`Unable to transcode Buffer [U_ILLEGAL_ARGUMENT_ERROR]`, { code: 'U_ILLEGAL_ARGUMENT_ERROR', errno: 1 });
  let s = Buffer.prototype.toString.call(source, from);
  if (to === 'ascii') s = s.replace(/[^\x00-\x7f]/gu, '?');
  if (to === 'latin1') s = s.replace(/[^\x00-\xff]/gu, '?');
  return Buffer.from(s, to);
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
