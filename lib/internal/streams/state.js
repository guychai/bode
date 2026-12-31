'use strict';
const { validateInteger } = require('internal/validators');
const { codes: { ERR_INVALID_ARG_VALUE } } = require('internal/errors');
let defaultBytes = 64 * 1024, defaultObjects = 16, chosen;
/** What the program chose with setDefaultHighWaterMark(), if anything. */
const getUserDefaultHighWaterMark = () => chosen;
const getDefaultHighWaterMark = (objectMode) => (objectMode ? defaultObjects : defaultBytes);
function setDefaultHighWaterMark(objectMode, value) {
  validateInteger(value, 'value', 0);
  if (objectMode) defaultObjects = value; else defaultBytes = chosen = value;
}
function getHighWaterMark(state, options, duplexKey, isDuplex) {
  const hwm = options.highWaterMark != null ? options.highWaterMark : isDuplex ? options[duplexKey] : null;
  if (hwm != null) {
    if (!Number.isInteger(hwm) || hwm < 0) throw new ERR_INVALID_ARG_VALUE(isDuplex ? `options.${duplexKey}` : 'options.highWaterMark', hwm);
    return Math.floor(hwm);
  }
  return getDefaultHighWaterMark(state.objectMode);
}
/** Accessors for what a stream's state keeps as bits of `bits`: one bit; or a bit that says whether the property `key` has a value other than `none`. */
const flag = (bit) => ({ __proto__: null, enumerable: false, get() { return (this.bits & bit) !== 0; }, set(v) { if (v) this.bits |= bit; else this.bits &= ~bit; } });
const rare = (bit, key, none, alias) => ({
  __proto__: null, enumerable: false,
  get() { return (this.bits & bit) !== 0 ? this[key] : none; },
  set(v) { if (v && v !== alias) { this[key] = v; this.bits |= bit; } else if ((this.bits & bit) !== 0) { this[key] = v; this.bits &= ~bit; } },
});
// The bits that others than the two kinds of streams look at
const READABLE_ENDED = 1 << 1, RESUME_SCHEDULED = 1 << 9, READING_MORE = 1 << 17, WRITABLE_ENDED = 1 << 6;
// Both kinds have these, in the same places: destroy() works on either
const OBJECT_MODE = 1, CONSTRUCTED = 1 << 4, ERROR_EMITTED = 1 << 10, EMIT_CLOSE = 1 << 11, AUTO_DESTROY = 1 << 12, DESTROYED = 1 << 13, CLOSED = 1 << 14, CLOSE_EMITTED = 1 << 15, HAS_ERROR = 1 << 26;
module.exports = { READABLE_ENDED, RESUME_SCHEDULED, READING_MORE, WRITABLE_ENDED, OBJECT_MODE, CONSTRUCTED, ERROR_EMITTED, EMIT_CLOSE, AUTO_DESTROY, DESTROYED, CLOSED, CLOSE_EMITTED, HAS_ERROR, flag, rare, getUserDefaultHighWaterMark, getHighWaterMark, getDefaultHighWaterMark, setDefaultHighWaterMark };
