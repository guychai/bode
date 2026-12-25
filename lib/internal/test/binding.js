'use strict';
// With --expose-internals, Node's tests reach into its native bindings through this module. These
// are the modules here that have the shape of such a binding.
const bindings = {
  __proto__: null,
  cares_wrap: () => require('internal/dns/cares'),
  constants: () => require('internal/constants'),
  trace_events() { const { trace, isTraceCategoryEnabled } = require('internal/trace_events'); return { trace, isTraceCategoryEnabled }; },
  uv() {
    const { errnoTable, errnoMap, errnoName } = require('internal/errors');
    const uv = { errname: errnoName, getErrorMap: () => new Map(errnoMap), getErrorMessage: (n) => errnoMap.get(n)?.[1] ?? `Unknown system error ${n}` };
    for (const [n, name] of errnoTable) Object.defineProperty(uv, `UV_${name}`, { __proto__: null, value: -n, enumerable: true });
    return uv;
  },
};
const loaded = { __proto__: null };
function internalBinding(name) {
  if (bindings[name] === undefined) throw Object.assign(new Error(`No such binding: ${name}`), { code: 'ERR_INVALID_MODULE' });
  return loaded[name] ??= bindings[name]();
}
process.emitWarning('These APIs are for internal testing only. Do not use them.', 'internal/test/binding');
module.exports = { internalBinding };
