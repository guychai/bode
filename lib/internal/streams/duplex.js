'use strict';
const { Stream } = require('internal/streams/legacy');
const Readable = require('internal/streams/readable');
const Writable = require('internal/streams/writable');
const destroyImpl = require('internal/streams/destroy');
module.exports = Duplex;
Stream.Duplex = Duplex;
Object.setPrototypeOf(Duplex.prototype, Readable.prototype);
Object.setPrototypeOf(Duplex, Readable);
for (const method in Writable.prototype) if (Object.hasOwn(Writable.prototype, method)) Duplex.prototype[method] ||= Writable.prototype[method];

function Duplex(options) {
  if (!(this instanceof Duplex)) return new Duplex(options);
  this._events ??= { __proto__: null, close: undefined, error: undefined, prefinish: undefined, finish: undefined, drain: undefined, data: undefined, end: undefined, readable: undefined };
  this._readableState = new Readable.ReadableState(options, this, true);
  this._writableState = new Writable.WritableState(options, this, true);
  if (options) {
    this.allowHalfOpen = options.allowHalfOpen !== false;
    if (options.readable === false) Object.assign(this._readableState, { readable: false, ended: true, endEmitted: true });
    if (options.writable === false) Object.assign(this._writableState, { writable: false, ending: true, ended: true, finished: true });
    for (const n of ['read', 'write', 'writev', 'destroy', 'final', 'construct']) if (typeof options[n] === 'function') this[`_${n}`] = options[n];
    if (options.signal) require('internal/streams/add-abort-signal').addAbortSignal(options.signal, this);
  } else this.allowHalfOpen = true;
  Stream.call(this, options);
  if (this._construct != null) {
    destroyImpl.construct(this, () => { Readable._onConstructed(this); Writable._afterConstruct(this); });
  }
}
const wd = Object.getOwnPropertyDescriptors(Writable.prototype);
Object.defineProperties(Duplex.prototype, {
  writable: { __proto__: null, ...wd.writable },
  ...Object.fromEntries(['writableHighWaterMark', 'writableObjectMode', 'writableBuffer', 'writableLength', 'writableFinished', 'writableCorked', 'writableEnded', 'writableNeedDrain', 'writableAborted'].map((k) => [k, { __proto__: null, ...wd[k] }])),
  destroyed: {
    __proto__: null,
    get() { return this._readableState === undefined || this._writableState === undefined ? false : this._readableState.destroyed && this._writableState.destroyed; },
    set(value) { if (this._readableState && this._writableState) { this._readableState.destroyed = value; this._writableState.destroyed = value; } },
  },
});
Duplex.prototype.destroy = Writable.prototype.destroy;
Duplex.fromWeb = (pair, options) => require('internal/webstreams/adapters').newStreamDuplexFromReadableWritablePair(pair, options);
Duplex.toWeb = (duplex, options) => require('internal/webstreams/adapters').newReadableWritablePairFromDuplex(duplex, options);
Duplex.from = (body) => require('internal/streams/duplexify')(body, 'body');
