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
/** What an offset that is no number stands for: the beginning if it is left out, else an error. */
function startOf(offset) { if (offset !== undefined) validateNumber(offset, 'offset'); return 0; }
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
// (Which element is written first shows in what is said about an immutable one.)
function writeBytes(buf, value, offset, size, little) {
  if (!little && (size === 2 || size > 4)) buf[offset] = 0;
  for (let i = 0; i < size; i++) { buf[little ? offset + i : offset + size - 1 - i] = value % 256; value = Math.floor(value / 256); }
  return offset + size;
}
// Kinds of numbers for sys.readNumber.
const kBigInt64 = 7, kBigUInt64 = 8;

const scratch = new Uint8Array(8), asFloat = new Float32Array(scratch.buffer), asDouble = new Float64Array(scratch.buffer);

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
  buf[offset + 3] = value; buf[offset + 2] = value >>> 8; buf[offset + 1] = value >>> 16; buf[offset] = value >>> 24;
  return offset + 4;
}
function write8(buf, value, offset, min, max) {
  validateNumber(offset, 'offset');
  if (value > max || value < min) throw new ERR_OUT_OF_RANGE('value', `>= ${min} and <= ${max}`, value);
  if (buf[offset] === undefined) boundsError(offset, buf.length - 1);
  buf[offset] = value;
  return offset + 1;
}
function checkVariable(buf, offset, byteLength) {
  if (offset === undefined) throw new ERR_INVALID_ARG_TYPE('offset', 'number', offset);
  checkByteLength(byteLength); checkOffset(buf, offset, byteLength);
}
function writeUInt(buf, value, offset, byteLength, little) {
  checkByteLength(byteLength);
  value = +value;
  if (byteLength === 1) return write8(buf, value, offset, 0, 0xff);
  checkInt(value, 0, 2 ** (8 * byteLength) - 1, buf, offset, byteLength);
  return writeBytes(buf, value, offset, byteLength, little);
}
function writeInt(buf, value, offset, byteLength, little) {
  checkByteLength(byteLength);
  value = +value;
  if (byteLength === 1) return write8(buf, value, offset, -0x80, 0x7f);
  checkInt(value, -(2 ** (8 * byteLength - 1)), 2 ** (8 * byteLength - 1) - 1, buf, offset, byteLength);
  value = Math.trunc(value);
  return writeBytes(buf, value < 0 ? value + 2 ** (8 * byteLength) : value, offset, byteLength, little);
}
const view = (buf, offset) => new DataView(buf.buffer, buf.byteOffset + offset, 8);
function readBig(buf, offset, get, little) { checkOffset(buf, offset, 8); return view(buf, offset)[get](0, little); }
function writeBig(buf, value, offset, min, max, little) {
  checkInt(value, min, max, buf, offset, 8);
  buf[offset] = 0;
  view(buf, offset).setBigUint64(0, value & 0xffffffffffffffffn, little);
  return offset + 8;
}
/** The same functions under names with `Uint`. */
function alias(P, start, ends) { for (const end of ends) P[`${start}Uint${end}`] = P[`${start}UInt${end}`]; }

/**
 * Puts them on Buffer.prototype, in the order, with the names and the counts of arguments of Node's.
 * Written out for each size and order of bytes: plain accesses to elements are what the JIT is best at.
 */
function addNumbers(P) {
  P.readBigUInt64LE = function readBigUInt64LE(offset = 0) { return sys.readNumber(this, offset, kBigUInt64, true) ?? readBig(this, offset, 'getBigUint64', true); };
  P.readBigUInt64BE = function readBigUInt64BE(offset = 0) { return sys.readNumber(this, offset, kBigUInt64, false) ?? readBig(this, offset, 'getBigUint64', false); };
  alias(P, 'readBig', ['64LE', '64BE']);
  P.readBigInt64LE = function readBigInt64LE(offset = 0) { return sys.readNumber(this, offset, kBigInt64, true) ?? readBig(this, offset, 'getBigInt64', true); };
  P.readBigInt64BE = function readBigInt64BE(offset = 0) { return sys.readNumber(this, offset, kBigInt64, false) ?? readBig(this, offset, 'getBigInt64', false); };
  P.writeBigUInt64LE = function writeBigUInt64LE(value, offset = 0) { return writeBig(this, value, offset, 0n, 0xffffffffffffffffn, true); };
  P.writeBigUInt64BE = function writeBigUInt64BE(value, offset = 0) { return writeBig(this, value, offset, 0n, 0xffffffffffffffffn, false); };
  alias(P, 'writeBig', ['64LE', '64BE']);
  P.writeBigInt64LE = function writeBigInt64LE(value, offset = 0) { return writeBig(this, value, offset, -0x8000000000000000n, 0x7fffffffffffffffn, true); };
  P.writeBigInt64BE = function writeBigInt64BE(value, offset = 0) { return writeBig(this, value, offset, -0x8000000000000000n, 0x7fffffffffffffffn, false); };

  P.readUIntLE = function readUIntLE(offset, byteLength) { checkVariable(this, offset, byteLength); return readUInt(this, offset, byteLength, true); };
  P.readUInt32LE = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const first = this[offset], last = this[offset + 3];
    if (first === undefined || last === undefined) checkOffset(this, offset, 4);
    return (first | this[offset + 1] << 8 | this[offset + 2] << 16 | last << 24) >>> 0;
  };
  P.readUInt16LE = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const first = this[offset], last = this[offset + 1];
    if (first === undefined || last === undefined) checkOffset(this, offset, 2);
    return first | last << 8;
  };
  P.readUInt8 = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const value = this[offset];
    if (value === undefined) checkOffset(this, offset, 1);
    return value;
  };
  P.readUIntBE = function readUIntBE(offset, byteLength) { checkVariable(this, offset, byteLength); return readUInt(this, offset, byteLength, false); };
  P.readUInt32BE = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const first = this[offset], last = this[offset + 3];
    if (first === undefined || last === undefined) checkOffset(this, offset, 4);
    return (first << 24 | this[offset + 1] << 16 | this[offset + 2] << 8 | last) >>> 0;
  };
  P.readUInt16BE = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const first = this[offset], last = this[offset + 1];
    if (first === undefined || last === undefined) checkOffset(this, offset, 2);
    return first << 8 | last;
  };
  alias(P, 'read', ['LE', '32LE', '16LE', '8', 'BE', '32BE', '16BE']);

  P.readIntLE = function readIntLE(offset, byteLength) { checkVariable(this, offset, byteLength); return readInt(this, offset, byteLength, true); };
  P.readInt32LE = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const first = this[offset], last = this[offset + 3];
    if (first === undefined || last === undefined) checkOffset(this, offset, 4);
    return first | this[offset + 1] << 8 | this[offset + 2] << 16 | last << 24;
  };
  P.readInt16LE = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const first = this[offset], last = this[offset + 1];
    if (first === undefined || last === undefined) checkOffset(this, offset, 2);
    return (first | last << 8) << 16 >> 16;
  };
  P.readInt8 = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const value = this[offset];
    if (value === undefined) checkOffset(this, offset, 1);
    return value << 24 >> 24;
  };
  P.readIntBE = function readIntBE(offset, byteLength) { checkVariable(this, offset, byteLength); return readInt(this, offset, byteLength, false); };
  P.readInt32BE = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const first = this[offset], last = this[offset + 3];
    if (first === undefined || last === undefined) checkOffset(this, offset, 4);
    return first << 24 | this[offset + 1] << 16 | this[offset + 2] << 8 | last;
  };
  P.readInt16BE = function(offset) {
    if (typeof offset !== 'number') offset = startOf(offset);
    const first = this[offset], last = this[offset + 1];
    if (first === undefined || last === undefined) checkOffset(this, offset, 2);
    return (first << 8 | last) << 16 >> 16;
  };

  P.writeUIntLE = function writeUIntLE(value, offset, byteLength) { return writeUInt(this, value, offset, byteLength, true); };
  P.writeUInt32LE = function writeUInt32LE(value, offset = 0) { return write32LE(this, +value, offset, 0, 0xffffffff); };
  P.writeUInt16LE = function writeUInt16LE(value, offset = 0) { return write16LE(this, +value, offset, 0, 0xffff); };
  P.writeUInt8 = function writeUInt8(value, offset = 0) { return write8(this, +value, offset, 0, 0xff); };
  P.writeUIntBE = function writeUIntBE(value, offset, byteLength) { return writeUInt(this, value, offset, byteLength, false); };
  P.writeUInt32BE = function writeUInt32BE(value, offset = 0) { return write32BE(this, +value, offset, 0, 0xffffffff); };
  P.writeUInt16BE = function writeUInt16BE(value, offset = 0) { return write16BE(this, +value, offset, 0, 0xffff); };
  alias(P, 'write', ['LE', '32LE', '16LE', '8', 'BE', '32BE', '16BE']);

  P.writeIntLE = function writeIntLE(value, offset, byteLength) { return writeInt(this, value, offset, byteLength, true); };
  P.writeInt32LE = function writeInt32LE(value, offset = 0) { return write32LE(this, +value, offset, -0x80000000, 0x7fffffff); };
  P.writeInt16LE = function writeInt16LE(value, offset = 0) { return write16LE(this, +value, offset, -0x8000, 0x7fff); };
  P.writeInt8 = function writeInt8(value, offset = 0) { return write8(this, +value, offset, -0x80, 0x7f); };
  P.writeIntBE = function writeIntBE(value, offset, byteLength) { return writeInt(this, value, offset, byteLength, false); };
  P.writeInt32BE = function writeInt32BE(value, offset = 0) { return write32BE(this, +value, offset, -0x80000000, 0x7fffffff); };
  P.writeInt16BE = function writeInt16BE(value, offset = 0) { return write16BE(this, +value, offset, -0x8000, 0x7fff); };

  P.readFloatLE = function readFloatForwards(offset = 0) {
    checkOffset(this, offset, 4);
    for (let i = 0; i < 4; i++) scratch[i] = this[offset + i];
    return asFloat[0];
  };
  P.readFloatBE = function readFloatBackwards(offset = 0) {
    checkOffset(this, offset, 4);
    for (let i = 0; i < 4; i++) scratch[3 - i] = this[offset + i];
    return asFloat[0];
  };
  P.readDoubleLE = function readDoubleForwards(offset = 0) {
    checkOffset(this, offset, 8);
    for (let i = 0; i < 8; i++) scratch[i] = this[offset + i];
    return asDouble[0];
  };
  P.readDoubleBE = function readDoubleBackwards(offset = 0) {
    checkOffset(this, offset, 8);
    for (let i = 0; i < 8; i++) scratch[7 - i] = this[offset + i];
    return asDouble[0];
  };
  P.writeFloatLE = function writeFloatForwards(value, offset = 0) {
    value = +value;
    checkOffset(this, offset, 4);
    asFloat[0] = value;
    for (let i = 0; i < 4; i++) this[offset + i] = scratch[i];
    return offset + 4;
  };
  P.writeFloatBE = function writeFloatBackwards(value, offset = 0) {
    value = +value;
    checkOffset(this, offset, 4);
    asFloat[0] = value;
    for (let i = 0; i < 4; i++) this[offset + i] = scratch[3 - i];
    return offset + 4;
  };
  P.writeDoubleLE = function writeDoubleForwards(value, offset = 0) {
    value = +value;
    checkOffset(this, offset, 8);
    asDouble[0] = value;
    for (let i = 0; i < 8; i++) this[offset + i] = scratch[i];
    return offset + 8;
  };
  P.writeDoubleBE = function writeDoubleBackwards(value, offset = 0) {
    value = +value;
    checkOffset(this, offset, 8);
    asDouble[0] = value;
    for (let i = 0; i < 8; i++) this[offset + i] = scratch[7 - i];
    return offset + 8;
  };
}

module.exports = { addNumbers };
