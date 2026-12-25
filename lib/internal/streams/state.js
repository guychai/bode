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
module.exports = { getUserDefaultHighWaterMark, getHighWaterMark, getDefaultHighWaterMark, setDefaultHighWaterMark };
