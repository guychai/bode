'use strict';
const { Stream } = require('internal/streams/legacy');
const Readable = require('internal/streams/readable');
const Writable = require('internal/streams/writable');
const destroyImpl = require('internal/streams/destroy');
const { DESTROYED } = require('internal/streams/state');
module.exports = Duplex;
Stream.Duplex = Duplex;
Object.setPrototypeOf(Duplex.prototype, Readable.prototype);
Object.setPrototypeOf(Duplex, Readable);
for (const method in Writable.prototype) if (Object.hasOwn(Writable.prototype, method)) Duplex.prototype[method] ||= Writable.prototype[method];

function Duplex(options) {
  if (!(this instanceof Duplex)) return new Duplex(options);
  this._events ??= { close: undefined, error: undefined, prefinish: undefined, finish: undefined, drain: undefined, data: undefined, end: undefined, readable: undefined };
  this._readableState = new Readable.ReadableState(options, this, true);
  this._writableState = new Writable.WritableState(options, this, true);
  if (options) {
    this.allowHalfOpen = options.allowHalfOpen !== false;
    if (options.readable === false) { const r = this._readableState; r.readable = false; r.ended = true; r.endEmitted = true; }
    if (options.writable === false) { const w = this._writableState; w.writable = false; w.ending = true; w.ended = true; w.finished = true; }
    if (typeof options.read === 'function') this._read = options.read;
    if (typeof options.write === 'function') this._write = options.write;
    if (typeof options.writev === 'function') this._writev = options.writev;
    if (typeof options.destroy === 'function') this._destroy = options.destroy;
    if (typeof options.final === 'function') this._final = options.final;
    if (typeof options.construct === 'function') this._construct = options.construct;
    if (options.signal) require('internal/streams/add-abort-signal').addAbortSignalChecked(options.signal, this);
  } else this.allowHalfOpen = true;
  Stream.call(this, options);
  if (this._construct != null) {
    destroyImpl.construct(this, () => { destroyImpl.onConstructed(this); destroyImpl.afterConstruct(this); });
  }
}
const wd = Object.getOwnPropertyDescriptors(Writable.prototype);
Duplex.prototype.destroy = Writable.prototype.destroy;
Object.defineProperties(Duplex.prototype, {
  writable: { __proto__: null, ...wd.writable },
  ...Object.fromEntries(['writableHighWaterMark', 'writableObjectMode', 'writableBuffer', 'writableLength', 'writableFinished', 'writableCorked', 'writableEnded', 'writableNeedDrain'].map((k) => [k, { __proto__: null, ...wd[k] }])),
  destroyed: {
    __proto__: null,
    get() {
      const r = this._readableState, w = this._writableState;
      if (r === undefined || w === undefined) return false;
      return r.bits !== undefined && w.bits !== undefined ? (r.bits & w.bits & DESTROYED) !== 0 : r.destroyed && w.destroyed;
    },
    set(value) { if (this._readableState && this._writableState) { this._readableState.destroyed = value; this._writableState.destroyed = value; } },
  },
});
Duplex.fromWeb = (pair, options) => require('internal/webstreams/adapters').newStreamDuplexFromReadableWritablePair(pair, options);
Duplex.toWeb = (duplex, options) => require('internal/webstreams/adapters').newReadableWritablePairFromDuplex(duplex, options);
Duplex.from = (body) => require('internal/streams/duplexify')(body, 'body');
