'use strict';
// Installs Node's global properties.
const { defineLazy, defineLazyGetter, defineLazyProperties } = require('internal/util');
const g = globalThis;
const hidden = (name, value) => Object.defineProperty(g, name, { __proto__: null, value, writable: true, enumerable: false, configurable: true });
const visible = (name, value) => Object.defineProperty(g, name, { __proto__: null, value, writable: true, enumerable: true, configurable: true });

delete g.print; delete g.$262; // the engine's own, for test262
Object.defineProperty(g, Symbol.toStringTag, { __proto__: null, value: 'global', writable: false, enumerable: false, configurable: true });
visible('global', g);
for (const [name, get, known] of [['process', undefined, process], ['Buffer', () => require('buffer').Buffer]]) {
  let value = known, load = get; // (a getter this short becomes a part of the code that reads the name)
  Object.defineProperty(g, name, {
    __proto__: null, enumerable: false, configurable: true,
    get: () => { if (load !== undefined) { value = load(); load = undefined; } return value; }, set(v) { load = undefined; value = v; },
  });
}
require('internal/realm').installInto(g);
{
  const setLanguage = () => {
    const { LC_ALL, LC_MESSAGES, LANG } = process.env, language = /^[a-z]{2,3}(?![A-Za-z])/.exec(LC_ALL || LC_MESSAGES || LANG || '')?.[0] ?? 'en';
    sys.setZoneName((time) => require('internal/intl/datetime').zoneNameAt(time), language !== 'en');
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
defineLazyGetter(g, 'navigator', () => require('internal/navigator').navigator);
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
defineLazyProperties(g, 'internal/fetch/formdata', ['FormData'], false);
defineLazyProperties(g, 'internal/fetch/headers', ['Headers'], false);
defineLazyProperties(g, 'internal/fetch/request', ['Request'], false);
defineLazyProperties(g, 'internal/fetch/response', ['Response'], false);
defineLazyProperties(g, 'internal/fetch/events', ['CloseEvent', 'ErrorEvent'], false);
defineLazyProperties(g, 'internal/fetch/websocket', ['WebSocket'], false);
defineLazyProperties(g, 'internal/fetch/eventsource', ['EventSource'], false);
// what the command line turns on and off
const { getOption } = require('internal/options');
if (getOption('--experimental-shadow-realm')) sys.setShadowRealms((start, own) => start(own, require('internal/builtins'), process));
const takeAway = () => { if (getOption('--experimental-websocket') === false) { delete g.WebSocket; delete g.CloseEvent; } };
takeAway();
require('internal/moment').holds({ renew() { require('internal/realm').disableProto(g.Object); takeAway(); } });
if (!getOption('--experimental-eventsource')) delete g.EventSource;
if (getOption('--experimental-web-worker')) defineLazyProperties(g, 'internal/webworker', ['Worker'], false);
if (getOption('--experimental-global-navigator') === false) delete g.navigator;
if (getOption('--webstorage') !== false) {
  defineLazyProperties(g, 'internal/webstorage', ['Storage'], false);
  // enumerable only with a file, so that {...globalThis} does not warn
  let local;
  Object.defineProperty(g, 'localStorage', {
    __proto__: null, enumerable: (getOption('--localstorage-file') ?? '') !== '', configurable: true,
    get() { return (local ??= require('internal/webstorage').localStorage); },
    set(value) { local = value; },
  });
  let session, replaced = false;
  Object.defineProperty(g, 'sessionStorage', Object.getOwnPropertyDescriptor({
    get sessionStorage() { return replaced ? session : (session ??= require('internal/webstorage').sessionStorage); },
    set sessionStorage(value) { replaced = true; session = value; },
  }, 'sessionStorage'));
}
// what a program makes of these names from here on does not reach the library
sys.keepGlobals();
