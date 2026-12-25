'use strict';
// With --expose-internals, Node's tests reach into its native bindings, and process.binding() gives some. These
// are the modules here that have the shape of such a binding.
const bindings = {
  __proto__: null,
  cares_wrap: () => require('internal/dns/cares'),
  constants: () => require('internal/constants'),
  // Functions of C are of one kind here: the symbols name what Node keeps on its faster ones, and nothing has them.
  ffi() {
    const symbols = ['kFastArguments', 'kFastBufferInvoke', 'kSbArguments', 'kSbInvokeSlow', 'kSbReturn', 'kSbSharedBuffer'].map((name) => [name, Symbol(name)]);
    return { ...require('ffi'), charIsSigned: true, uintptrMax: 2n ** 64n - 1n, ...Object.fromEntries(symbols) };
  },
  http2: () => require('internal/http2/binding'),
  // Only what tests ask of it: whether an address can be bound.
  tcp_wrap() {
    const { bindTo, inetAddr } = require('internal/stream_handle');
    class TCP {
      #bound = null;
      #bind(host, port, family) {
        const r = bindTo(inetAddr(host, port, family), family);
        if (typeof r === 'number') return r;
        this.#bound = r;
        return 0;
      }
      bind(host, port) { return this.#bind(host, port, 4); }
      bind6(host, port) { return this.#bind(host, port, 6); }
      close() { this.#bound?.close(); this.#bound = null; }
    }
    return { TCP, constants: { __proto__: null, SOCKET: 0, SERVER: 1, UV_TCP_IPV6ONLY: 1, UV_TCP_REUSEPORT: 2 } };
  },
  inspector: () => ({ isEnabled: () => require('internal/inspector/server').isListening() || require('internal/inspector/agent').state.waiting, registerAsyncHook: require('internal/inspector/async').registerAsyncHook, url: () => require('internal/inspector/server').url() }),
  heap_utils: () => ({ buildEmbedderGraph: () => [] }), // no objects of the runtime itself are in snapshots
  tls_wrap: () => ({ TLSWrap: require('internal/tls/wrap').TLSWrap, HAVE_SSL_TRACE: true }),
  trace_events() { const { trace, isTraceCategoryEnabled } = require('internal/trace_events'); return { trace, isTraceCategoryEnabled }; },
  uv() {
    const { errnoTable, errnoMap, errnoName } = require('internal/errors');
    const { deprecate } = require('internal/util'), late = require('internal/options').getOption('--pending-deprecation');
    const uv = { errname: late ? deprecate(errnoName, 'Directly calling process.binding(\'uv\').errname(<val>) is being deprecated. Please make sure to use util.getSystemErrorName() instead.', 'DEP0119') : errnoName, getErrorMap: () => new Map(errnoMap), getErrorMessage: (n) => errnoMap.get(n)?.[1] ?? `Unknown system error ${n}` };
    for (const [n, name] of errnoTable) Object.defineProperty(uv, `UV_${name}`, { __proto__: null, value: -n, enumerable: true });
    return uv;
  },
};
const loaded = { __proto__: null };
function internalBinding(name) {
  if (bindings[name] === undefined) throw Object.assign(new Error(`No such binding: ${name}`), { code: 'ERR_INVALID_MODULE' });
  return loaded[name] ??= bindings[name]();
}
module.exports = { internalBinding };
