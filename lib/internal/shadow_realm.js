'use strict';
// Node's part of a ShadowRealm (--experimental-shadow-realm). This file runs in the new realm, for each one again, as a
// function of (sys, main, process): `sys` belongs to the realm, `main` is require() of the main realm. No object of the main
// realm may reach the code of the user here, or that code could get out. So the realm has its own copy of the library, made
// when it is needed, and errors of the main realm are made anew.

/** Modules that hold the state of the process. They stay those of the main realm. */
const shared = new Set(['internal/options', 'internal/loop', 'internal/timers', 'timers', 'internal/process/task_queues', 'internal/async_hooks', 'internal/async_context', 'internal/trace_events',
  'internal/perf_observe', 'internal/process/permission', 'internal/warnings', 'internal/source_map']);
const loaded = { __proto__: null };
function requireHere(id) {
  let m = loaded[id];
  if (m !== undefined) return m.exports;
  if (shared.has(id)) return main(id);
  m = loaded[id] = { id, exports: {}, loaded: false };
  try { sys.compileBuiltin(id, 'exports, require, module, process, sys')(m.exports, requireHere, m, process, sys); } catch (err) { delete loaded[id]; throw err; }
  m.loaded = true;
  return m.exports;
}
loaded['internal/builtins'] = { id: 'internal/builtins', exports: Object.assign(requireHere, { loaded, names: main('internal/builtins').names }), loaded: true };

const { defineLazy, defineLazyProperties } = requireHere('internal/util');
requireHere('internal/realm').installInto(globalThis);
// what the Web's standards expose everywhere (WebIDL's [Exposed=*])
defineLazyProperties(globalThis, 'internal/url', ['URL', 'URLSearchParams'], false);
defineLazy(globalThis, 'DOMException', () => requireHere('internal/domexception'), false);
defineLazyProperties(globalThis, 'internal/quota_exceeded', ['QuotaExceededError'], false);
defineLazyProperties(globalThis, 'internal/abort_controller', ['AbortController', 'AbortSignal'], false);
defineLazyProperties(globalThis, 'internal/event_target', ['Event', 'EventTarget', 'CustomEvent'], false);
defineLazyProperties(globalThis, 'internal/encoding', ['TextEncoder', 'TextDecoder'], false);
defineLazyProperties(globalThis, 'stream/web', ['TransformStream', 'TransformStreamDefaultController', 'WritableStream', 'WritableStreamDefaultController', 'WritableStreamDefaultWriter',
  'ReadableStream', 'ReadableStreamDefaultReader', 'ReadableStreamBYOBReader', 'ReadableStreamBYOBRequest', 'ReadableByteStreamController', 'ReadableStreamDefaultController',
  'ByteLengthQueuingStrategy', 'CountQueuingStrategy', 'TextEncoderStream', 'TextDecoderStream', 'CompressionStream', 'DecompressionStream'], false);

const kinds = { __proto__: null, TypeError, SyntaxError, RangeError, URIError };
/** What `work` returns, which has to be a primitive. */
function ask(work) {
  try { return work(); } catch (err) {
    const copy = new (kinds[err?.name] ?? Error)(`${err?.message}`);
    if (typeof err?.code === 'string') copy.code = err.code;
    throw copy;
  }
}
const resolve = (specifier, referrer) => ask(() => main('internal/modules/esm/loader').resolveForShadow(`${specifier}`, referrer));
const steps = {
  __proto__: null,
  resolve,
  load(url, type) {
    let format;
    const source = ask(() => { let text; ({ format, text } = main('internal/modules/esm/loader').loadForShadow(url, type)); return text; });
    if (format !== 'json') return sys.newSourceModule(url, source);
    const value = JSON.parse(source);
    const id = sys.newSyntheticModule(url, ['default'], () => { sys.setSyntheticExport(id, 'default', value); });
    return id;
  },
  meta(url, object) {
    if (url.startsWith('file:')) {
      object.filename = ask(() => main('internal/url').fileURLToPath(url));
      object.dirname = ask(() => main('path').dirname(object.filename));
    }
    object.main = false;
    object.resolve = (specifier) => resolve(specifier, url);
    object.url = url;
  },
  temporal(...args) { return requireHere('internal/intl/datetime').temporalToLocale(...args); },
  prepare(...args) { return requireHere('internal/callsite').prepare(...args); },
};
return (step, ...args) => steps[step](...args);
