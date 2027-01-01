'use strict';
// Installs Node's global properties.
const { defineLazy, defineLazyGetter, defineLazyProperties } = require('internal/util');
const g = globalThis;
const hidden = (name, value) => Object.defineProperty(g, name, { __proto__: null, value, writable: true, enumerable: false, configurable: true });
const visible = (name, value) => Object.defineProperty(g, name, { __proto__: null, value, writable: true, enumerable: true, configurable: true });

delete g.print; delete g.$262; // the engine's own, for test262
Object.defineProperty(g, Symbol.toStringTag, { __proto__: null, value: 'global', writable: false, enumerable: false, configurable: true });
visible('global', g);
/** Names that stay accessors, as in Node. */
const replaceable = (name, get, known) => {
  let value = known, load = get; // (a getter this short becomes a part of the code that reads the name)
  Object.defineProperty(g, name, {
    __proto__: null, enumerable: false, configurable: true,
    get: () => { if (load !== undefined) { value = load(); load = undefined; } return value; }, set(v) { load = undefined; value = v; },
  });
};
replaceable('process', undefined, process);
Object.defineProperty(g, 'Buffer', { __proto__: null, get: () => require('buffer').Buffer, configurable: true });
sys.markLazy(g, 'Buffer');
require('internal/realm').installInto(g);
{
  const setLanguage = () => {
    // (the environment of the process: that of a worker may be another)
    const given = ['LC_ALL', 'LC_MESSAGES', 'LANG'].map((k) => sys.getenv(k)).find((v) => typeof v === 'string' && v !== ''), language = /^[a-z]{2,3}(?![A-Za-z])/.exec(given ?? '')?.[0] ?? 'en';
    sys.setZoneName((summer, offset) => require('internal/intl/datetime').zoneNameOf(summer, offset), language !== 'en');
  };
  setLanguage();
  require('internal/moment').holds({ renew: setLanguage });
  sys.temporal(8, (object, locales, options) => require('internal/intl/datetime').temporalToLocale(object, locales, options));
}
hidden('console', require('internal/console').globalConsole);
const t = require('timers');
visible('clearImmediate', t.clearImmediate);
visible('setImmediate', t.setImmediate);
visible('clearInterval', t.clearInterval);
visible('clearTimeout', t.clearTimeout);
visible('setInterval', t.setInterval);
visible('setTimeout', t.setTimeout);
visible('queueMicrotask', require('internal/process/task_queues').queueMicrotask);
defineLazy(g, 'structuredClone', () => require('internal/structured_clone').structuredClone);
defineLazyProperties(g, 'internal/worker/messaging', ['MessageChannel', 'MessagePort', 'MessageEvent', 'BroadcastChannel'], false);
defineLazy(g, 'atob', () => require('buffer').atob);
defineLazy(g, 'btoa', () => require('buffer').btoa);
defineLazy(g, 'DOMException', () => require('internal/domexception'), false);
defineLazyProperties(g, 'internal/quota_exceeded', ['QuotaExceededError'], false);
const { URL, URLSearchParams } = require('internal/url'); // module loading needs it anyway
hidden('URL', URL);
hidden('URLSearchParams', URLSearchParams);
defineLazyProperties(g, 'internal/urlpattern', ['URLPattern'], false);
defineLazyProperties(g, 'internal/event_target', ['Event', 'EventTarget', 'CustomEvent'], false);
defineLazyProperties(g, 'internal/abort_controller', ['AbortController', 'AbortSignal'], false);
defineLazyProperties(g, 'internal/encoding', ['TextEncoder', 'TextDecoder'], false);
defineLazyProperties(g, 'buffer', ['Blob', 'File'], false);
defineLazyProperties(g, 'perf_hooks', ['Performance', 'PerformanceEntry', 'PerformanceMark', 'PerformanceMeasure', 'PerformanceObserver', 'PerformanceObserverEntryList', 'PerformanceResourceTiming'], false);
defineLazyProperties(g, 'internal/navigator', ['Navigator'], false);
defineLazyProperties(g, 'stream/web', ['ReadableStream', 'ReadableStreamDefaultReader', 'ReadableStreamBYOBReader', 'ReadableStreamBYOBRequest', 'ReadableByteStreamController', 'ReadableStreamDefaultController',
  'WritableStream', 'WritableStreamDefaultController', 'WritableStreamDefaultWriter', 'TransformStream', 'TransformStreamDefaultController', 'ByteLengthQueuingStrategy', 'CountQueuingStrategy',
  'TextEncoderStream', 'TextDecoderStream', 'CompressionStream', 'DecompressionStream'], false);
visible('fetch', function fetch(input, init = undefined) { return Reflect.apply(require('internal/fetch/fetch').fetch, undefined, arguments); });
defineLazyProperties(g, 'internal/crypto/webcrypto', ['Crypto', 'SubtleCrypto', 'CryptoKey'], false);
// these stay accessors
{
  let crypto, performance;
  const { get: getCrypto } = Object.getOwnPropertyDescriptor({ get crypto() {
    if (this !== g && this != null) throw new (require('internal/errors').codes.ERR_INVALID_THIS)('nullish or must be the global object');
    return (crypto ??= require('internal/crypto/webcrypto').crypto);
  } }, 'crypto');
  Object.defineProperty(g, 'crypto', { __proto__: null, get: getCrypto, set: undefined, configurable: true, enumerable: true });
  let replaced = false;
  Object.defineProperty(g, 'performance', Object.getOwnPropertyDescriptor({
    get performance() { return replaced ? performance : (performance ??= require('perf_hooks').performance); },
    set performance(value) { replaced = true; performance = value; },
  }, 'performance'));
}
// a program that uses one of these may look for the dispatcher of all requests, which lies on the global object under a symbol
for (const name of ['FormData', 'Headers', 'Request', 'Response']) {
  defineLazy(g, name, () => {
    const all = require(`internal/fetch/${name.toLowerCase()}`);
    require('internal/fetch/agent').getGlobalDispatcher();
    return all[name];
  }, false);
}
defineLazyProperties(g, 'internal/fetch/events', ['ErrorEvent'], false);
// what the command line turns on and off: when bode starts, and again in a heap that goes on elsewhere, where it only does what is not as it was here
{
  const { getOption } = require('internal/options'), state = new Map();
  const web = (id, ...names) => [() => defineLazyProperties(g, id, names, false), () => { for (const name of names) delete g[name]; }];
  const [addSocket, removeSocket] = web('internal/fetch/websocket', 'WebSocket'), [addClose, removeClose] = web('internal/fetch/events', 'CloseEvent');
  const storage = () => {
    defineLazyProperties(g, 'internal/webstorage', ['Storage'], false);
    let local;
    Object.defineProperty(g, 'localStorage', {
      __proto__: null, enumerable: false, configurable: true,
      get() { return (local ??= require('internal/webstorage').localStorage); },
      set(value) { local = value; },
    });
    let session, replaced = false;
    Object.defineProperty(g, 'sessionStorage', Object.getOwnPropertyDescriptor({
      get sessionStorage() { return replaced ? session : (session ??= require('internal/webstorage').sessionStorage); },
      set sessionStorage(value) { replaced = true; session = value; },
    }, 'sessionStorage'));
  };
  const isGiven = (value) => Boolean(value), isNotRefused = (value) => value !== false;
  const switches = [
    [isNotRefused, '--experimental-websocket', () => { addSocket(); addClose(); }, () => { removeSocket(); removeClose(); }],
    [isGiven, '--experimental-eventsource', ...web('internal/fetch/eventsource', 'EventSource')],
    [isGiven, '--experimental-web-worker', ...web('internal/webworker', 'Worker')],
    // this one stays an accessor
    [isNotRefused, '--experimental-global-navigator', () => defineLazyGetter(g, 'navigator', () => require('internal/navigator').navigator), () => { delete g.navigator; }],
    [isNotRefused, '--webstorage', storage, () => { for (const name of ['Storage', 'localStorage', 'sessionStorage']) delete g[name]; }],
    [isGiven, '--experimental-shadow-realm', () => {
      sys.setShadowRealms((start, own) => start(own, require('internal/builtins'), process));
      require('internal/natives').register(globalThis.ShadowRealm.prototype, () => ['Node / ShadowRealm', 0]);
    }, () => {}],
    // enumerable only with a file, so that {...globalThis} does not warn
    [isGiven, '--localstorage-file', () => { if (Object.hasOwn(g, 'localStorage')) Object.defineProperty(g, 'localStorage', { enumerable: true }); }, () => {}],
  ];
  const adapt = () => {
    for (const [isOn, option, add, remove] of switches) {
      const on = isOn(getOption(option));
      if (on !== (state.get(option) ?? false)) if (on) add(); else remove();
      state.set(option, on);
    }
  };
  adapt();
  require('internal/moment').holds({ renew() { require('internal/realm').disableProto(g.Object); adapt(); } });
}
// what a program makes of these names from here on does not reach the library
sys.keepGlobals();
// (the library keeps the class itself, not the accessor, which gives what a program has set)
replaceable('Buffer', () => require('buffer').Buffer);
