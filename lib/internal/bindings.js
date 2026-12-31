'use strict';
// With --expose-internals, Node's tests reach into its native bindings, and process.binding() gives some. These
// are the modules here that have the shape of such a binding.
const bindings = {
  __proto__: null,
  buffer: () => ({ arrayBufferAlignedOffset(buffer, alignment) { const over = Number(sys.ffiAddress(buffer) % BigInt(alignment)); return over === 0 ? 0 : alignment - over; } }),
  cares_wrap: () => require('internal/dns/cares'),
  constants: () => require('internal/constants'),
  // Functions of C are of one kind here: the symbols name what Node keeps on its faster ones, and nothing has them.
  ffi() {
    const symbols = ['kFastArguments', 'kFastBufferInvoke', 'kSbArguments', 'kSbInvokeSlow', 'kSbReturn', 'kSbSharedBuffer'].map((name) => [name, Symbol(name)]);
    return { ...require('ffi'), charIsSigned: true, uintptrMax: 2n ** 64n - 1n, ...Object.fromEntries(symbols) };
  },
  http2: () => require('internal/http2/binding'),
  // A native object no serializer knows, with a value only addons could use.
  js_stream() {
    class JSStream { get _externalStream() { return sys.addonAddress(0x1000); } }
    Object.defineProperty(JSStream.prototype, require('internal/options').kHostObject, { __proto__: null, value: true }); // cannot be cloned
    return { JSStream };
  },
  // The prototype is that of all TCP sockets. One that is made here is only good for what tests ask of it: whether an address can be bound, and which one it was.
  tcp_wrap() {
    const { bindTo, inetAddr, TCP: Handle } = require('internal/stream_handle');
    class Bound {
      #bound = null;
      #bind(host, port, family) {
        if (this.#bound !== null) return -22;
        const r = bindTo(inetAddr(host, port, family), family);
        if (typeof r === 'number') return r;
        this.#bound = r;
        return 0;
      }
      bind(host, port) { return this.#bind(host, port, 4); }
      bind6(host, port) { return this.#bind(host, port, 6); }
      get fd() { return this.#bound?.fd ?? -1; }
      listen(backlog) { return this.#bound === null && this.bind('0.0.0.0', 0) || this.#bound.listen(backlog || 511); }
      getsockname(out) { if (this.#bound === null) return -9; Object.assign(out, this.#bound.getsockname()); return 0; }
      close() { this.#bound?.close(); this.#bound = null; }
    }
    function TCP() { return new Bound(); }
    TCP.prototype = Handle.prototype;
    return { TCP, constants: { __proto__: null, SOCKET: 0, SERVER: 1, UV_TCP_IPV6ONLY: 1, UV_TCP_REUSEPORT: 2 } };
  },
  timers: () => ({ getLibuvNow: require('internal/loop').updateTime }),
  inspector: () => ({ isEnabled: () => require('internal/inspector/server').isListening() || require('internal/inspector/agent').state.waiting, registerAsyncHook: require('internal/inspector/async').registerAsyncHook, url: () => require('internal/inspector/server').url() }),
  heap_utils: () => ({ buildEmbedderGraph: () => [] }), // no objects of the runtime itself are in snapshots
  tls_wrap: () => ({ TLSWrap: require('internal/tls/wrap').TLSWrap, HAVE_SSL_TRACE: true }),
  trace_events() { const { trace, isTraceCategoryEnabled } = require('internal/trace_events'); return { trace, isTraceCategoryEnabled }; },
  util: () => ({
    isInsideNodeModules: require('internal/util').isInsideNodeModules,
    getProxyDetails(value, both = true) { const p = sys.proxyDetails(value); return p === undefined || both ? p : p[0]; },
    previewEntries(value, keyed) { const p = sys.previewEntries(value); return p === undefined ? p : keyed ? [p[1], p[0]] : p[1]; },
  }),
  uv() {
    const { errnoTable, errnoMap, errnoName } = require('internal/errors');
    const uv = { errname: require('internal/util').pendingDeprecate(errnoName, 'Directly calling process.binding(\'uv\').errname(<val>) is being deprecated. Please make sure to use util.getSystemErrorName() instead.', 'DEP0119'), getErrorMap: () => new Map(errnoMap), getErrorMessage: (n) => errnoMap.get(n)?.[1] ?? `Unknown system error ${n}` };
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
