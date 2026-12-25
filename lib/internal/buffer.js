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
// Kinds of numbers for sys.readNumber and writeNumber; these two plus the size for integers.
const unsignedKind = 100, signedKind = 200, kFloat32 = 10, kFloat64 = 11, kBigInt64 = 7, kBigUInt64 = 8;

/** Puts them on Buffer.prototype. */
function addNumbers(P) {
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
}

module.exports = { addNumbers };
