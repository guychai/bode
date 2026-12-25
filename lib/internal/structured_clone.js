'use strict';
const { codes: { ERR_MISSING_ARGS } } = require('internal/errors');
function structuredClone(value, options = undefined) {
  if (arguments.length === 0) throw new ERR_MISSING_ARGS('The value argument must be specified');
  const bad = (m) => { const e = new TypeError(`Failed to execute 'structuredClone': ${m}`); e.code = 'ERR_INVALID_ARG_TYPE'; throw e; };
  if (options != null && typeof options !== 'object' && typeof options !== 'function') bad('Options cannot be converted to a dictionary');
  const transfer = options?.transfer;
  let list = [];
  if (transfer !== undefined) {
    if (transfer === null || typeof transfer !== 'object' || typeof transfer[Symbol.iterator] !== 'function') bad('transfer in Options cannot be converted to sequence.');
    list = [...transfer];
  }
  if (list.length === 0 && (value === null || (typeof value !== 'object' && typeof value !== 'symbol' && typeof value !== 'function'))) return value;
  const { pack, unpack } = require('internal/worker/messaging');
  return unpack(pack(value, list));
}
module.exports = { structuredClone };
