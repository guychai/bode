'use strict';
const { aggregateTwoErrors, codes: { ERR_INVALID_ARG_TYPE, ERR_STREAM_NULL_VALUES } } = require('internal/errors');
/** A Readable over an iterable, async iterable, string or Buffer. */
module.exports = function from(Readable, iterable, opts) {
  if (typeof iterable === 'string' || iterable instanceof Buffer) return new Readable({ objectMode: true, ...opts, read() { this.push(iterable); this.push(null); } });
  let iterator, isAsync;
  if (iterable?.[Symbol.asyncIterator]) { isAsync = true; iterator = iterable[Symbol.asyncIterator](); } else if (iterable?.[Symbol.iterator]) { isAsync = false; iterator = iterable[Symbol.iterator](); } else throw new ERR_INVALID_ARG_TYPE('iterable', ['Iterable'], iterable);
  const readable = new Readable({ objectMode: true, highWaterMark: 1, ...opts });
  let reading = false, isAsyncValues = false;
  readable._read = function() { if (!reading) { reading = true; if (isAsync) nextAsync(); else if (isAsyncValues) nextSyncWithAsyncValues(); else nextSync(); } };
  const originalDestroy = readable._destroy;
  readable._destroy = function(error, cb) {
    originalDestroy.call(this, error, (destroyError) => {
      const err = destroyError || error;
      close(err).then(() => process.nextTick(cb, err), (e) => process.nextTick(cb, aggregateTwoErrors(err, e)));
    });
  };
  async function close(error) {
    const hadError = error !== undefined && error !== null;
    if (hadError && typeof iterator.throw === 'function') { const { value, done } = await iterator.throw(error); await value; if (done) return; }
    if (typeof iterator.return === 'function') { const { value } = await iterator.return(); await value; }
  }
  function nextSync() {
    for (;;) {
      try {
        const { value, done } = iterator.next();
        if (done) { readable.push(null); return; }
        if (value && typeof value.then === 'function') { isAsyncValues = true; nextSyncWithAsyncValues(value); return; }
        if (value === null) { reading = false; throw new ERR_STREAM_NULL_VALUES(); }
        if (readable.push(value)) continue;
        reading = false;
      } catch (err) { readable.destroy(err); }
      return;
    }
  }
  async function nextSyncWithAsyncValues(first) {
    for (;;) {
      try {
        let res;
        if (first !== undefined) { res = await first; first = undefined; } else { const { value, done } = iterator.next(); if (done) { readable.push(null); return; } res = value && typeof value.then === 'function' ? await value : value; }
        if (res === null) { reading = false; throw new ERR_STREAM_NULL_VALUES(); }
        if (readable.push(res)) continue;
        reading = false;
      } catch (err) { readable.destroy(err); }
      return;
    }
  }
  async function nextAsync() {
    for (;;) {
      try {
        const { value, done } = await iterator.next();
        if (done) { readable.push(null); return; }
        if (value === null) { reading = false; throw new ERR_STREAM_NULL_VALUES(); }
        if (readable.push(value)) continue;
        reading = false;
      } catch (err) { readable.destroy(err); }
      return;
    }
  }
  return readable;
};
