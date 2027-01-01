'use strict';
const { aggregateTwoErrors, codes: { ERR_MULTIPLE_CALLBACK }, AbortError } = require('internal/errors');
const { AUTO_DESTROY, CLOSED, CLOSE_EMITTED, CONSTRUCTED, DESTROYED, EMIT_CLOSE, ERROR_EMITTED } = require('internal/streams/state');
const { kIsDestroyed, isDestroyed, isFinished, isServerRequest } = require('internal/streams/utils');
const kDestroy = Symbol('kDestroy'), kConstruct = Symbol('kConstruct');

/** Whether one of the two sides has the bit. */
const either = (w, r, bit) => ((w?.bits | r?.bits) & bit) !== 0;
function checkError(err, w, r) {
  if (!err) return;
  err.stack; // eslint-disable-line no-unused-expressions
  if (w && !w.errored) w.errored = err;
  if (r && !r.errored) r.errored = err;
}
function destroy(err, cb) {
  const r = this._readableState, w = this._writableState, s = w || r;
  if (either(w, r, DESTROYED)) { if (typeof cb === 'function') cb(); return this; }
  checkError(err, w, r);
  if (w) w.bits |= DESTROYED;
  if (r) r.bits |= DESTROYED;
  if ((s.bits & CONSTRUCTED) === 0) this.once(kDestroy, function(er) { _destroy(this, aggregateTwoErrors(er, err), cb); });
  else _destroy(this, err, cb);
  return this;
}
function _destroy(self, err, cb) {
  let called = false;
  function onDestroy(er) {
    if (called) return;
    called = true;
    const r = self._readableState, w = self._writableState;
    checkError(er, w, r);
    if (w) w.bits |= CLOSED;
    if (r) r.bits |= CLOSED;
    if (typeof cb === 'function') cb(er);
    if (er) process.nextTick(emitErrorCloseNT, self, er); else process.nextTick(emitCloseNT, self);
  }
  try { self._destroy(err || null, onDestroy); } catch (er) { onDestroy(er); }
}
function emitErrorCloseNT(self, err) { emitErrorNT(self, err); emitCloseNT(self); }
function emitCloseNT(self) {
  const r = self._readableState, w = self._writableState;
  if (w) w.bits |= CLOSE_EMITTED;
  if (r) r.bits |= CLOSE_EMITTED;
  if (either(w, r, EMIT_CLOSE)) self.emit('close');
}
function emitErrorNT(self, err) {
  const r = self._readableState, w = self._writableState;
  if (either(w, r, ERROR_EMITTED)) return;
  if (w) w.bits |= ERROR_EMITTED;
  if (r) r.bits |= ERROR_EMITTED;
  self.emit('error', err);
}
/** (One assignment after the other: machine code calls the setters for that, but not where the value goes on.) */
function undestroy() {
  const r = this._readableState, w = this._writableState;
  if (r) {
    r.constructed = true; r.closed = false; r.closeEmitted = false; r.destroyed = false; r.errored = null; r.errorEmitted = false; r.reading = false;
    const over = r.readable === false;
    r.ended = over; r.endEmitted = over;
  }
  if (w) {
    w.constructed = true; w.destroyed = false; w.closed = false; w.closeEmitted = false; w.errored = null; w.errorEmitted = false; w.finalCalled = false; w.prefinished = false;
    const over = w.writable === false;
    w.ended = over; w.ending = over; w.finished = over;
  }
}
function errorOrDestroy(stream, err, sync) {
  const r = stream._readableState, w = stream._writableState;
  if (either(w, r, DESTROYED)) return this;
  if (either(w, r, AUTO_DESTROY)) stream.destroy(err);
  else if (err) {
    err.stack; // eslint-disable-line no-unused-expressions
    if (w && !w.errored) w.errored = err;
    if (r && !r.errored) r.errored = err;
    if (sync) process.nextTick(emitErrorNT, stream, err); else emitErrorNT(stream, err);
  }
  return undefined;
}
function construct(stream, cb) {
  if (typeof stream._construct !== 'function') return;
  const r = stream._readableState, w = stream._writableState;
  if (r) r.constructed = false;
  if (w) w.constructed = false;
  stream.once(kConstruct, cb);
  if (stream.listenerCount(kConstruct) > 1) return;
  process.nextTick(constructNT, stream);
}
function constructNT(stream) {
  let called = false;
  function onConstruct(err) {
    if (called) { errorOrDestroy(stream, err ?? new ERR_MULTIPLE_CALLBACK()); return; }
    called = true;
    const r = stream._readableState, w = stream._writableState, s = w || r;
    if (r) r.constructed = true;
    if (w) w.constructed = true;
    if (s.destroyed) stream.emit(kDestroy, err);
    else if (err) errorOrDestroy(stream, err, true);
    else stream.emit(kConstruct);
  }
  try { stream._construct((err) => process.nextTick(onConstruct, err)); } catch (err) { process.nextTick(onConstruct, err); }
}
function destroyer(stream, err) {
  if (!stream || isDestroyed(stream)) return;
  if (!err && !isFinished(stream)) err = new AbortError();
  if (isServerRequest(stream)) { stream.socket = null; stream.destroy(err); } else if (typeof stream.setHeader === 'function' && typeof stream.abort === 'function') stream.abort();
  else if (typeof stream.req?.abort === 'function') stream.req.abort();
  else if (typeof stream.destroy === 'function') stream.destroy(err);
  else if (typeof stream.close === 'function') stream.close();
  else if (err) process.nextTick((s, e) => { s.emit('error', e); process.nextTick(() => s.emit('close')); }, stream, err);
  else process.nextTick((s) => s.emit('close'), stream);
  if (!stream.destroyed) stream[kIsDestroyed] = true;
}
module.exports = { construct, destroyer, destroy, undestroy, errorOrDestroy };
