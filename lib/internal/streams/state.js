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
    if (!Number.isInteger(hwm) || hwm < 0) throw new ERR_INVALID_ARG_VALUE(isDuplex && options.highWaterMark == null ? `options.${duplexKey}` : 'options.highWaterMark', hwm);
    return Math.floor(hwm);
  }
  return getDefaultHighWaterMark(state.objectMode);
}
/** Accessors for what a stream's state keeps as bits of `bits`: one bit; or a bit that says whether the property `key` has a value other than `none`. */
const flag = (bit) => ({ __proto__: null, enumerable: false, get() { return (this.bits & bit) !== 0; }, set(v) { if (v) this.bits |= bit; else this.bits &= ~bit; } });
const rare = (bit, key, none) => ({
  __proto__: null, enumerable: false,
  get() { return (this.bits & bit) !== 0 ? this[key] : none; },
  set(v) { if (v) { this[key] = v; this.bits |= bit; } else if ((this.bits & bit) !== 0) { this[key] = v; this.bits &= ~bit; } },
});
// The bits that others than the two kinds of streams look at
const READABLE_ENDED = 1 << 1, WRITABLE_ENDED = 1 << 4;
module.exports = { READABLE_ENDED, WRITABLE_ENDED, flag, rare, getUserDefaultHighWaterMark, getHighWaterMark, getDefaultHighWaterMark, setDefaultHighWaterMark };
