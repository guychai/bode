'use strict';
// The methods of Buffer that read and write numbers.
const { codes: { ERR_BUFFER_OUT_OF_BOUNDS, ERR_INVALID_ARG_TYPE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateNumber } = require('internal/validators');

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
// Kinds of numbers for sys.readNumber.
const kBigInt64 = 7, kBigUInt64 = 8;

const scratch = new Uint8Array(8), asFloat = new Float32Array(scratch.buffer), asDouble = new Float64Array(scratch.buffer);

// Written out for each size and order of bytes: plain accesses to elements are what the JIT is best at.
const fixed = {
  readUInt16LE: function(offset = 0) {
    const first = this[offset], last = this[offset + 1];
    if (typeof offset !== 'number' || first === undefined || last === undefined) checkOffset(this, offset, 2);
    return first | last << 8;
  },
  readUInt16BE: function(offset = 0) {
    const first = this[offset], last = this[offset + 1];
    if (typeof offset !== 'number' || first === undefined || last === undefined) checkOffset(this, offset, 2);
    return first << 8 | last;
  },
  readUInt32LE: function(offset = 0) {
    const first = this[offset], last = this[offset + 3];
    if (typeof offset !== 'number' || first === undefined || last === undefined) checkOffset(this, offset, 4);
    return (first | this[offset + 1] << 8 | this[offset + 2] << 16 | last << 24) >>> 0;
  },
  readUInt32BE: function(offset = 0) {
    const first = this[offset], last = this[offset + 3];
    if (typeof offset !== 'number' || first === undefined || last === undefined) checkOffset(this, offset, 4);
    return (first << 24 | this[offset + 1] << 16 | this[offset + 2] << 8 | last) >>> 0;
  },
  readInt16LE: function(offset = 0) {
    const first = this[offset], last = this[offset + 1];
    if (typeof offset !== 'number' || first === undefined || last === undefined) checkOffset(this, offset, 2);
    return (first | last << 8) << 16 >> 16;
  },
  readInt16BE: function(offset = 0) {
    const first = this[offset], last = this[offset + 1];
    if (typeof offset !== 'number' || first === undefined || last === undefined) checkOffset(this, offset, 2);
    return (first << 8 | last) << 16 >> 16;
  },
  readInt32LE: function(offset = 0) {
    const first = this[offset], last = this[offset + 3];
    if (typeof offset !== 'number' || first === undefined || last === undefined) checkOffset(this, offset, 4);
    return first | this[offset + 1] << 8 | this[offset + 2] << 16 | last << 24;
  },
  readInt32BE: function(offset = 0) {
    const first = this[offset], last = this[offset + 3];
    if (typeof offset !== 'number' || first === undefined || last === undefined) checkOffset(this, offset, 4);
    return first << 24 | this[offset + 1] << 16 | this[offset + 2] << 8 | last;
  },
  writeUInt16LE: function(value, offset = 0) { return write16LE(this, +value, offset, 0, 0xffff); },
  writeUInt16BE: function(value, offset = 0) { return write16BE(this, +value, offset, 0, 0xffff); },
  writeUInt32LE: function(value, offset = 0) { return write32LE(this, +value, offset, 0, 0xffffffff); },
  writeUInt32BE: function(value, offset = 0) { return write32BE(this, +value, offset, 0, 0xffffffff); },
  writeInt16LE: function(value, offset = 0) { return write16LE(this, +value, offset, -0x8000, 0x7fff); },
  writeInt16BE: function(value, offset = 0) { return write16BE(this, +value, offset, -0x8000, 0x7fff); },
  writeInt32LE: function(value, offset = 0) { return write32LE(this, +value, offset, -0x80000000, 0x7fffffff); },
  writeInt32BE: function(value, offset = 0) { return write32BE(this, +value, offset, -0x80000000, 0x7fffffff); },
  readFloatLE: function(offset = 0) {
    checkOffset(this, offset, 4);
    for (let i = 0; i < 4; i++) scratch[i] = this[offset + i];
    return asFloat[0];
  },
  readFloatBE: function(offset = 0) {
    checkOffset(this, offset, 4);
    for (let i = 0; i < 4; i++) scratch[3 - i] = this[offset + i];
    return asFloat[0];
  },
  readDoubleLE: function(offset = 0) {
    checkOffset(this, offset, 8);
    for (let i = 0; i < 8; i++) scratch[i] = this[offset + i];
    return asDouble[0];
  },
  readDoubleBE: function(offset = 0) {
    checkOffset(this, offset, 8);
    for (let i = 0; i < 8; i++) scratch[7 - i] = this[offset + i];
    return asDouble[0];
  },
  writeFloatLE: function(value, offset = 0) {
    value = +value;
    checkOffset(this, offset, 4);
    asFloat[0] = value;
    for (let i = 0; i < 4; i++) this[offset + i] = scratch[i];
    return offset + 4;
  },
  writeFloatBE: function(value, offset = 0) {
    value = +value;
    checkOffset(this, offset, 4);
    asFloat[0] = value;
    for (let i = 0; i < 4; i++) this[offset + i] = scratch[3 - i];
    return offset + 4;
  },
  writeDoubleLE: function(value, offset = 0) {
    value = +value;
    checkOffset(this, offset, 8);
    asDouble[0] = value;
    for (let i = 0; i < 8; i++) this[offset + i] = scratch[i];
    return offset + 8;
  },
  writeDoubleBE: function(value, offset = 0) {
    value = +value;
    checkOffset(this, offset, 8);
    asDouble[0] = value;
    for (let i = 0; i < 8; i++) this[offset + i] = scratch[7 - i];
    return offset + 8;
  },
};
function write16LE(buf, value, offset, min, max) {
  checkInt(value, min, max, buf, offset, 2);
  buf[offset] = value; buf[offset + 1] = value >>> 8;
  return offset + 2;
}
function write16BE(buf, value, offset, min, max) {
  checkInt(value, min, max, buf, offset, 2);
  buf[offset] = value >>> 8; buf[offset + 1] = value;
  return offset + 2;
}
function write32LE(buf, value, offset, min, max) {
  checkInt(value, min, max, buf, offset, 4);
  buf[offset] = value; buf[offset + 1] = value >>> 8; buf[offset + 2] = value >>> 16; buf[offset + 3] = value >>> 24;
  return offset + 4;
}
function write32BE(buf, value, offset, min, max) {
  checkInt(value, min, max, buf, offset, 4);
  buf[offset] = value >>> 24; buf[offset + 1] = value >>> 16; buf[offset + 2] = value >>> 8; buf[offset + 3] = value;
  return offset + 4;
}

/** Puts them on Buffer.prototype. */
function addNumbers(P) {
  const def = (name, fn) => { Object.defineProperty(fn, 'name', { value: name }); P[name] = fn; };
  for (const name of Object.keys(fixed)) P[name] = fixed[name];
  for (const [endian, little] of [['LE', true], ['BE', false]]) {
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
  }
  def('readUInt8', function(offset = 0) { checkOffset(this, offset, 1); return this[offset]; });
  def('readInt8', function(offset = 0) { checkOffset(this, offset, 1); return (this[offset] << 24) >> 24; });
  def('writeUInt8', function(value, offset = 0) { value = +value; validateNumber(offset, 'offset'); if (value > 255 || value < 0) throw new ERR_OUT_OF_RANGE('value', '>= 0 and <= 255', value); if (this[offset] === undefined) boundsError(offset, this.length - 1); this[offset] = value; return offset + 1; });
  def('writeInt8', function(value, offset = 0) { value = +value; validateNumber(offset, 'offset'); if (value > 127 || value < -128) throw new ERR_OUT_OF_RANGE('value', '>= -128 and <= 127', value); if (this[offset] === undefined) boundsError(offset, this.length - 1); this[offset] = value; return offset + 1; });
  for (const n of Object.keys(P)) if (/^(read|write)(Big)?UInt/.test(n)) P[n.replace('UInt', 'Uint')] = P[n];
}

module.exports = { addNumbers };
