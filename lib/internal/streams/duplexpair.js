'use strict';
const Duplex = require('internal/streams/duplex');
const kCallback = Symbol('Callback'), kInit = Symbol('InitOtherSide');
class DuplexSide extends Duplex {
  #other = null;
  constructor(options) { super(options); this[kCallback] = null; }
  [kInit](other) { this.#other = other; }
  _read() { const cb = this[kCallback]; if (cb) { this[kCallback] = null; cb(); } }
  _write(chunk, encoding, callback) {
    if (chunk.length === 0) process.nextTick(callback);
    else { this.#other.push(chunk); this.#other[kCallback] = callback; }
  }
  _final(callback) { this.#other.on('end', callback); this.#other.push(null); }
  _destroy(err, callback) {
    const other = this.#other;
    if (other !== null && !other.destroyed) process.nextTick(() => { if (other.destroyed) return; if (err) other.destroy(); else other.push(null); }); // the error is not the other side's
    callback(err);
  }
}
module.exports = function duplexPair(options) {
  const a = new DuplexSide(options), b = new DuplexSide(options);
  a[kInit](b); b[kInit](a);
  return [a, b];
};
