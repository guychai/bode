'use strict';
const { codes: { ERR_MISSING_ARGS } } = require('internal/errors');
const { uncloneable } = require('internal/worker/js_transferable');
function structuredClone(value, options) {
  if (arguments.length === 0) throw new ERR_MISSING_ARGS('The value argument must be specified');
  const bad = (m) => { const e = new TypeError(`Failed to execute 'structuredClone': ${m}`); e.code = 'ERR_INVALID_ARG_TYPE'; throw e; };
  if (options != null && typeof options !== 'object' && typeof options !== 'function') bad('Options cannot be converted to a dictionary');
  const transfer = options?.transfer;
  const list = transfer === undefined ? [] : require('internal/webidl').converters['sequence<object>'](transfer, { __proto__: null, prefix: "Failed to execute 'structuredClone'", context: 'transfer in Options' });
  if (list.length === 0 && (value === null || (typeof value !== 'object' && typeof value !== 'symbol' && typeof value !== 'function'))) return value;
  if (list.length === 0 && typeof value === 'object' && !uncloneable.any) { const copy = sys.clonePlain(value); if (copy !== undefined) return copy; }
  const { pack, unpack } = require('internal/worker/messaging');
  return unpack(pack(value, list));
}
module.exports = { structuredClone };
