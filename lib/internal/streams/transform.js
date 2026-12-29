'use strict';
const { codes: { ERR_METHOD_NOT_IMPLEMENTED } } = require('internal/errors');
const Duplex = require('internal/streams/duplex');
const { getHighWaterMark, READABLE_ENDED, WRITABLE_ENDED } = require('internal/streams/state');
Object.setPrototypeOf(Transform.prototype, Duplex.prototype);
Object.setPrototypeOf(Transform, Duplex);
const kCallback = Symbol('kCallback'), kTransformed = Symbol('kTransformed'), kLength = Symbol('kLength');

function Transform(options) {
  if (!(this instanceof Transform)) return new Transform(options);
  const readableHighWaterMark = options ? getHighWaterMark({ objectMode: !!(options.objectMode || options.readableObjectMode) }, options, 'readableHighWaterMark', true) : null;
  if (readableHighWaterMark === 0) options = { ...options, highWaterMark: null, readableHighWaterMark, writableHighWaterMark: options.writableHighWaterMark || 0 };
  Duplex.call(this, options);
  this._readableState.sync = false;
  this[kCallback] = null;
  const w = this._writableState;
  w[kLength] = 0;
  w[kTransformed] = null;
  if (options) {
    if (typeof options.transform === 'function') this._transform = options.transform;
    if (typeof options.flush === 'function') this._flush = options.flush;
  }
  this.on('prefinish', prefinish);
}
function final(cb) {
  if (typeof this._flush === 'function' && !this.destroyed) {
    this._flush((er, data) => {
      if (er) { if (cb) cb(er); else this.destroy(er); return; }
      if (data != null) this.push(data);
      this.push(null);
      if (cb) cb();
    });
  } else { this.push(null); if (cb) cb(); }
}
function prefinish() { if (this._final !== final) final.call(this); }
Transform.prototype._final = final;
Transform.prototype._transform = function(chunk, encoding, callback) { void chunk; void encoding; void callback; throw new ERR_METHOD_NOT_IMPLEMENTED('_transform()'); };
// `_transform` gets the same function each time, as the Writable below has only one write under way and one callback for all of them. Whoever calls `_write` with
// another callback gets a function of its own. (They are made apart from `_write`, which would need a scope for each chunk otherwise.)
const ownFunction = (stream, r, w, length, callback) => (err, val) => transformed(stream, r, w, length, callback, err, val);
const sharedFunction = (stream, r, w) => (err, val) => transformed(stream, r, w, w[kLength], w.onwrite, err, val);
function transformed(stream, r, w, length, callback, err, val) {
  if (err) { callback(err); return; }
  if (val != null) stream.push(val);
  if ((r.bits & READABLE_ENDED) !== 0) process.nextTick(callback);
  else if ((w.bits & WRITABLE_ENDED) !== 0 || length === r.length || r.length < r.highWaterMark) callback(); else stream[kCallback] = callback;
}
Transform.prototype._write = function(chunk, encoding, callback) {
  const r = this._readableState, w = this._writableState, length = r.length;
  if (callback !== w.onwrite) { this._transform(chunk, encoding, ownFunction(this, r, w, length, callback)); return; }
  w[kLength] = length;
  this._transform(chunk, encoding, w[kTransformed] ??= sharedFunction(this, r, w));
};
Transform.prototype._read = function() { if (this[kCallback]) { const cb = this[kCallback]; this[kCallback] = null; cb(); } };

function PassThrough(options) { if (!(this instanceof PassThrough)) return new PassThrough(options); Transform.call(this, options); }
Object.setPrototypeOf(PassThrough.prototype, Transform.prototype);
Object.setPrototypeOf(PassThrough, Transform);
PassThrough.prototype._transform = function(chunk, encoding, cb) { cb(null, chunk); };
module.exports = { Transform, PassThrough };
