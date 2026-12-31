'use strict';
const u = require('internal/streams/utils');
const { eos } = require('internal/streams/end-of-stream');
const { AbortError, codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_RETURN_VALUE } } = require('internal/errors');
const { destroyer } = require('internal/streams/destroy');
const Duplex = require('internal/streams/duplex');
const Readable = require('internal/streams/readable');
const Writable = require('internal/streams/writable');
const from = require('internal/streams/from');
class Duplexify extends Duplex {
  constructor(options) {
    super(options);
    if (options?.readable === false) Object.assign(this._readableState, { readable: false, ended: true, endEmitted: true });
    if (options?.writable === false) Object.assign(this._writableState, { writable: false, ending: true, ended: true, finished: true });
  }
}
module.exports = function duplexify(body, name) {
  if (u.isDuplexNodeStream(body)) return body;
  if (u.isReadableNodeStream(body)) return join({ readable: body });
  if (u.isWritableNodeStream(body)) return join({ writable: body });
  if (u.isNodeStream(body)) return join({ writable: false, readable: false });
  if (u.isReadableStream(body)) return join({ readable: Readable.fromWeb(body) });
  if (u.isWritableStream(body)) return join({ writable: Writable.fromWeb(body) });
  if (typeof body === 'function') {
    const { value, write, final, destroy } = fromAsyncGen(body);
    if (u.isDuplexNodeStream(value)) return value;
    if (u.isIterable(value)) return from(Duplexify, value, { objectMode: true, write, final, destroy });
    const then = value?.then;
    if (typeof then === 'function') {
      let d, finalized = false;
      const promise = then.call(value, (val) => {
        if (val != null) throw new ERR_INVALID_RETURN_VALUE('nully', 'body', val);
        // the function returned without reading all of its input: destroying the duplex tells the source
        if (!finalized) destroyer(d);
      }, (err) => destroyer(d, err));
      return (d = new Duplexify({ objectMode: true, readable: false, write, final(cb) { finalized = true; final(async () => { try { await promise; process.nextTick(cb, null); } catch (err) { process.nextTick(cb, err); } }); }, destroy }));
    }
    throw new ERR_INVALID_RETURN_VALUE('Iterable, AsyncIterable or AsyncFunction', name, value);
  }
  if (body !== null && typeof body === 'object' && require('internal/blob').isBlob(body)) return duplexify(body.arrayBuffer());
  if (u.isIterable(body)) return from(Duplexify, body, { objectMode: true, writable: false });
  if (u.isReadableStream(body?.readable) && u.isWritableStream(body?.writable)) return Duplexify.fromWeb(body);
  if (typeof body?.writable === 'object' || typeof body?.readable === 'object') {
    const side = (s, fits) => (s ? (fits(s) ? s : duplexify(s)) : undefined);
    return join({ readable: side(body.readable, u.isReadableNodeStream), writable: side(body.writable, u.isWritableNodeStream) });
  }
  const then = body?.then;
  if (typeof then === 'function') {
    let d;
    then.call(body, (val) => { if (val != null) d.push(val); d.push(null); }, (err) => destroyer(d, err));
    return (d = new Duplexify({ objectMode: true, writable: false, read() {} }));
  }
  throw new ERR_INVALID_ARG_TYPE(name, ['Blob', 'ReadableStream', 'WritableStream', 'Stream', 'Iterable', 'AsyncIterable', 'Function', '{ readable, writable } pair', 'Promise'], body);
};
function fromAsyncGen(fn) {
  let { promise, resolve } = Promise.withResolvers();
  const ac = new AbortController();
  const { signal } = ac;
  const value = fn((async function* () {
    while (true) {
      const p = promise;
      promise = null;
      const { chunk, done, cb } = await p;
      process.nextTick(cb);
      if (done) return;
      if (signal.aborted) throw new AbortError(undefined, { cause: signal.reason });
      ({ promise, resolve } = Promise.withResolvers());
      yield chunk;
    }
  })(), { signal });
  return {
    value,
    write(chunk, encoding, cb) { const r = resolve; resolve = null; r({ chunk, done: false, cb }); },
    final(cb) { const r = resolve; resolve = null; r({ done: true, cb }); },
    destroy(err, cb) {
      ac.abort(err);
      // a generator waiting for the next chunk sees the abort
      if (resolve !== null) { const r = resolve; resolve = null; r({ done: true, cb() {} }); }
      cb(err);
    },
  };
}
function join(pair) {
  const r = pair.readable && typeof pair.readable.read !== 'function' ? Readable.wrap(pair.readable) : pair.readable;
  const w = pair.writable;
  let readable = !!u.isReadable(r), writable = !!u.isWritable(w);
  let ondrain, onfinish, onreadable, onclose;
  function onfinished(err) { const cb = onclose; onclose = null; if (cb) cb(err); else if (err) d.destroy(err); }
  const d = new Duplexify({ readableObjectMode: !!r?.readableObjectMode, writableObjectMode: !!w?.writableObjectMode, readable, writable });
  if (writable) {
    eos(w, (err) => { writable = false; if (err) destroyer(r, err); onfinished(err); });
    d._write = (chunk, encoding, callback) => { if (w.write(chunk, encoding)) callback(); else ondrain = callback; };
    d._final = (callback) => { w.end(); onfinish = callback; };
    w.on('drain', () => { if (ondrain) { const cb = ondrain; ondrain = null; cb(); } });
    w.on('finish', () => { if (onfinish) { const cb = onfinish; onfinish = null; cb(); } });
  }
  if (readable) {
    eos(r, (err) => { readable = false; if (err) destroyer(w, err); onfinished(err); });
    r.on('readable', () => { if (onreadable) { const cb = onreadable; onreadable = null; cb(); } });
    r.on('end', () => d.push(null));
    d._read = () => { for (;;) { const buf = r.read(); if (buf === null) { onreadable = d._read; return; } if (!d.push(buf)) return; } };
  }
  d._destroy = (err, callback) => {
    if (!err && onclose !== null) err = new AbortError();
    onreadable = null; ondrain = null; onfinish = null;
    if (onclose === null) callback(err); else { onclose = callback; destroyer(w, err); destroyer(r, err); }
  };
  return d;
}
