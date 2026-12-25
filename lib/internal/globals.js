'use strict';
// Installs Node's global properties.
const { defineLazy, defineLazyProperties } = require('internal/util');
const g = globalThis;
const hidden = (name, value) => Object.defineProperty(g, name, { __proto__: null, value, writable: true, enumerable: false, configurable: true });
const visible = (name, value) => Object.defineProperty(g, name, { __proto__: null, value, writable: true, enumerable: true, configurable: true });

Object.defineProperty(g, Symbol.toStringTag, { __proto__: null, value: 'global', writable: false, enumerable: false, configurable: true });
visible('global', g);
for (const [name, get] of [['process', () => process], ['Buffer', () => require('buffer').Buffer]]) {
  let value;
  let has = false;
  Object.defineProperty(g, name, {
    __proto__: null, enumerable: false, configurable: true,
    get: () => (has ? value : (has = true, value = get())), set(v) { has = true; value = v; },
  });
}
hidden('console', require('internal/console').globalConsole);
const t = require('timers');
visible('clearImmediate', t.clearImmediate);
visible('setImmediate', t.setImmediate);
visible('clearInterval', t.clearInterval);
visible('clearTimeout', t.clearTimeout);
visible('setInterval', t.setInterval);
visible('setTimeout', t.setTimeout);
visible('queueMicrotask', require('internal/task_queues').queueMicrotask);
defineLazy(g, 'structuredClone', () => require('internal/structured_clone').structuredClone);
defineLazyProperties(g, 'internal/worker/messaging', ['MessageChannel', 'MessagePort', 'MessageEvent', 'BroadcastChannel'], false);
defineLazy(g, 'atob', () => require('buffer').atob);
defineLazy(g, 'btoa', () => require('buffer').btoa);
defineLazy(g, 'performance', () => require('perf_hooks').performance);
defineLazy(g, 'DOMException', () => require('internal/domexception'), false);
defineLazyProperties(g, 'internal/url', ['URL', 'URLSearchParams'], false);
defineLazyProperties(g, 'internal/event_target', ['Event', 'EventTarget', 'CustomEvent'], false);
defineLazyProperties(g, 'internal/abort_controller', ['AbortController', 'AbortSignal'], false);
defineLazyProperties(g, 'internal/encoding', ['TextEncoder', 'TextDecoder'], false);
defineLazyProperties(g, 'buffer', ['Blob', 'File'], false);
defineLazyProperties(g, 'perf_hooks', ['Performance', 'PerformanceEntry', 'PerformanceMark', 'PerformanceMeasure', 'PerformanceObserver', 'PerformanceObserverEntryList'], false);
defineLazy(g, 'navigator', () => ({ hardwareConcurrency: 1, language: 'en-US', languages: ['en-US'], userAgent: `Node.js/${process.version.slice(1).split('.')[0]}`, platform: 'linux' }), false);
defineLazyProperties(g, 'stream/web', ['ReadableStream', 'ReadableStreamDefaultReader', 'ReadableStreamBYOBReader', 'ReadableStreamBYOBRequest', 'ReadableByteStreamController', 'ReadableStreamDefaultController',
  'WritableStream', 'WritableStreamDefaultController', 'WritableStreamDefaultWriter', 'TransformStream', 'TransformStreamDefaultController', 'ByteLengthQueuingStrategy', 'CountQueuingStrategy',
  'TextEncoderStream', 'TextDecoderStream', 'CompressionStream', 'DecompressionStream'], false);
// Not implemented yet; defined because programs test for it.
visible('fetch', async function fetch() { throw Object.assign(new Error('bode does not implement fetch() yet'), { code: 'ERR_NOT_IMPLEMENTED' }); });
