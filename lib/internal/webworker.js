'use strict';
// The web's Worker (--experimental-web-worker): a worker thread whose global object is a
// DedicatedWorkerGlobalScope.
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_STATE, ERR_INVALID_THIS } } = require('internal/errors');
const { EventTarget, defineEventHandler, initEventTarget } = require('internal/event_target');
const { kEnumerableProperty } = require('internal/util');
const { converters, createDictionaryConverter, createEnumConverter, requiredArguments } = require('internal/webidl');
const { MessageChannel, MessageEvent, kReceivingPorts } = require('internal/worker/messaging');
const { Navigator, kCreate } = require('internal/navigator');
const { URL } = require('internal/url');
const { isJavaScript, parseDataURL } = require('internal/data_url');

const domException = (message, name) => new (require('internal/domexception'))(message, name);
const decode = (bytes) => new (require('internal/encoding').TextDecoder)().decode(bytes);
const errorEvent = (init) => new (require('internal/fetch/events').ErrorEvent)('error', { ...init, cancelable: true });
const guard = (key) => { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); };

/** Read-only attributes: `read` gets what `stateOf` finds for the receiver. */
function attributes(proto, stateOf, members) {
  for (const [key, read] of Object.entries(members)) {
    const get = { get() { return Reflect.apply(read, this, [stateOf(this)]); } }.get;
    Object.defineProperty(proto, key, { __proto__: null, configurable: true, enumerable: true, get: Object.defineProperty(get, 'name', { value: `get ${key}` }) });
  }
}
/** Lets an assignment put a property of its own over an attribute. */
function replaceable(proto, key, stateOf) {
  const { get } = Object.getOwnPropertyDescriptor(proto, key);
  const { set } = { set(value) { stateOf(this); Object.defineProperty(this, key, { __proto__: null, configurable: true, enumerable: true, writable: true, value }); } };
  Object.defineProperty(proto, key, { __proto__: null, configurable: true, enumerable: true, get, set: Object.defineProperty(set, 'name', { value: `set ${key}` }) });
}
function finish(proto, name, operations = []) {
  for (const key of operations) Object.defineProperty(proto, key, kEnumerableProperty);
  Object.defineProperty(proto, Symbol.toStringTag, { __proto__: null, configurable: true, value: name });
}

/** Passes the messages of a port on as events of `target`; returns what ends that. */
function forward(port, target) {
  const onMessage = (data) => target.dispatchEvent(new MessageEvent('message', { data, ports: port[kReceivingPorts] }));
  const onError = (data) => target.dispatchEvent(new MessageEvent('messageerror', { data }));
  port.on('message', onMessage);
  port.on('messageerror', onError);
  return () => { port.off('message', onMessage); port.off('messageerror', onError); };
}
/** The transfer list of postMessage(message, listOrOptions). */
function transferOf(given, options) {
  if (given === undefined) return undefined;
  if ((typeof given === 'object' && given !== null) || typeof given === 'function') {
    const method = given[Symbol.iterator];
    if (method != null) return converters['sequence<object>'](given, options, method);
  }
  return converters.StructuredSerializeOptions(given, options).transfer;
}

// ---- scripts

function dataScript(url) {
  const data = parseDataURL(url);
  return data !== null && isJavaScript(data.type) ? decode(data.body) : undefined;
}
function blobScript(blob, untyped = false) {
  if (blob === undefined) return undefined;
  const { readBlobSync, typeOfBlob } = require('internal/blob'), type = typeOfBlob(blob);
  return (untyped && type === '') || isJavaScript(type) ? decode(readBlobSync(blob)) : undefined;
}
const resolveBlob = (url) => (url.protocol === 'blob:' ? require('internal/blob').resolveObjectURL(url.href) : undefined);
/** What importScripts() runs for a URL. */
function importedScript(url, blob) {
  let source;
  if (url.protocol === 'file:') { try { source = require('fs').readFileSync(url, 'utf8'); } catch { /* reported below */ } }
  else if (url.protocol === 'data:') source = dataScript(url);
  else if (url.protocol === 'blob:') source = blobScript(blob);
  if (source === undefined) throw domException(`Failed to load script: ${url.href}`, 'NetworkError');
  return source;
}
const runClassic = (source, url) => sys.runScriptIn(sys.compileScript(source, url, url, 0, 0));
function runModule(source, url) {
  const { runWithLoader } = require('internal/modules/run_main');
  return runWithLoader(() => {
    const { protocol, pathname } = new URL(url);
    if (protocol === 'file:' && /\.[mc]?ts$/.test(pathname) && require('internal/options').getOption('--strip-types') !== false) {
      source = require('internal/typescript').stripModuleTypes(source, require('internal/url').fileURLToPath(url), url);
    }
    return require('internal/modules/esm/loader').evalModule(source, url);
  });
}

// ---- the scope inside the thread

const unlessThis = (map, name) => (o) => { const s = map.get(o); if (s === undefined) throw new ERR_INVALID_THIS(name); return s; };
let scope; // { location, base, name, type, port, navigator } of this thread, when it is a web worker
const scopes = new WeakMap();
/** (An object that inherits from the scope passes for it, as in Node.) */
const scopeOf = (o) => {
  for (let at = o; at !== null && typeof at === 'object'; at = Object.getPrototypeOf(at)) if (scopes.has(at)) return scopes.get(at);
  throw new ERR_INVALID_THIS('WorkerGlobalScope');
};
const dedicatedOf = unlessThis(scopes, 'DedicatedWorkerGlobalScope');

const navigators = new WeakMap();
class WorkerNavigator extends Navigator {
  constructor(key = undefined) { guard(key); super(key); navigators.set(this, true); }
}
attributes(WorkerNavigator.prototype, unlessThis(navigators, 'WorkerNavigator'), {
  appCodeName: () => 'Mozilla', appName: () => 'Netscape', product: () => 'Gecko', onLine: () => true, appVersion: () => process.version.slice(1),
  locks() { return Reflect.get(Navigator.prototype, 'locks', this); },
});
finish(WorkerNavigator.prototype, 'WorkerNavigator');

const locations = new WeakMap(), urlOf = unlessThis(locations, 'WorkerLocation');
class WorkerLocation {
  constructor(key = undefined, url = undefined) { guard(key); locations.set(this, url); }
  toString() { return urlOf(this).href; }
}
attributes(WorkerLocation.prototype, urlOf, Object.fromEntries(['href', 'origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'].map((key) => [key, (url) => url[key]])));
finish(WorkerLocation.prototype, 'WorkerLocation', ['toString']);

class WorkerGlobalScope extends EventTarget {
  constructor(key = undefined) { guard(key); super(); }
  importScripts(...urls) {
    const { type, base } = scopeOf(this), prefix = "Failed to execute 'importScripts' on 'WorkerGlobalScope'";
    urls = urls.map((url, i) => converters.USVString(url, { prefix, context: `Argument ${i + 1}` }));
    if (type === 'module') throw new ERR_INVALID_STATE.TypeError('importScripts() cannot be used in a module worker');
    // all URLs are looked at before the first script runs
    const scripts = urls.map((url) => {
      const parsed = URL.parse(url, base.href);
      if (parsed === null) throw domException(`Failed to parse URL: ${url}`, 'SyntaxError');
      return [parsed, resolveBlob(parsed)];
    });
    for (const [url, blob] of scripts) runClassic(importedScript(url, blob), url.href);
  }
}
attributes(WorkerGlobalScope.prototype, scopeOf, {
  self() { return this; },
  location: (s) => s.location,
  navigator: (s) => (s.navigator ??= new WorkerNavigator(kCreate)),
  crypto: () => require('internal/crypto/webcrypto').crypto,
  performance: () => require('perf_hooks').performance,
});
replaceable(WorkerGlobalScope.prototype, 'performance', scopeOf);
finish(WorkerGlobalScope.prototype, 'WorkerGlobalScope', ['importScripts']);
for (const name of ['error', 'languagechange', 'offline', 'online', 'rejectionhandled', 'unhandledrejection']) defineEventHandler(WorkerGlobalScope.prototype, name);

class DedicatedWorkerGlobalScope extends WorkerGlobalScope {
  postMessage(message, transferOrOptions = undefined) {
    const { port } = dedicatedOf(this), options = { __proto__: null, prefix: "Failed to execute 'postMessage' on 'DedicatedWorkerGlobalScope'", context: 'Argument 2' };
    requiredArguments(arguments.length, 1, options);
    port.postMessage(message, transferOf(transferOrOptions, options));
  }
  close() { dedicatedOf(this); process.exit(); }
}
attributes(DedicatedWorkerGlobalScope.prototype, dedicatedOf, { name: (s) => s.name });
replaceable(DedicatedWorkerGlobalScope.prototype, 'name', dedicatedOf);
finish(DedicatedWorkerGlobalScope.prototype, 'DedicatedWorkerGlobalScope', ['postMessage', 'close']);

/** Makes this thread's global object a DedicatedWorkerGlobalScope. */
function install({ url, name, type }, port) {
  const base = new URL(url), g = globalThis;
  const hidden = (o, key, value) => Object.defineProperty(o, key, { __proto__: null, configurable: true, writable: true, enumerable: false, value });
  if (type === 'classic' && base.protocol === 'file:') hidden(g, 'require', require('module').createRequire(base));
  const proto = Object.create(DedicatedWorkerGlobalScope.prototype);
  hidden(proto, 'constructor', DedicatedWorkerGlobalScope);
  Object.setPrototypeOf(g, proto);
  initEventTarget(g);
  scopes.set(g, scope = { location: new WorkerLocation(kCreate, base), base, name, type, port, navigator: undefined });
  forward(port, g);
  for (const key of ['navigator', 'Navigator', 'crypto', 'performance']) Reflect.deleteProperty(g, key); // the prototypes have them
  for (const key of ['addEventListener', 'dispatchEvent', 'removeEventListener', 'importScripts', 'postMessage', 'close']) {
    Object.defineProperty(g, key, { __proto__: null, configurable: true, writable: true, enumerable: true, value: Object.defineProperty(g[key].bind(g), 'name', { value: key }) });
  }
  for (const c of [WorkerGlobalScope, DedicatedWorkerGlobalScope, WorkerNavigator, WorkerLocation]) hidden(g, c.name, c);
}
/** Runs the script of a web worker thread. */
function start({ url, type, source }, filename) {
  source ??= require('fs').readFileSync(filename, 'utf8');
  if (type === 'module') runModule(source, url); else runClassic(source, url);
}

// ---- Worker

const convertOptions = createDictionaryConverter('WorkerOptions', [
  { key: 'name', converter: converters.DOMString, defaultValue: () => '' },
  { key: 'type', converter: createEnumConverter('WorkerType', ['classic', 'module']), defaultValue: () => 'classic' },
  { key: 'credentials', converter: createEnumConverter('RequestCredentials', ['omit', 'same-origin', 'include']), defaultValue: () => 'same-origin' },
]);
/** What a worker thread is started with, [file or source text, whether it is text], or null if there is no script. */
function entryOf(url) {
  let source;
  if (url.protocol === 'file:') return [url, false];
  if (url.protocol === 'data:') source = dataScript(url);
  else if (url.protocol === 'blob:') source = blobScript(resolveBlob(url), true);
  else throw domException(`Worker scripts must be file:, data: or blob: URLs: ${url.href}`, 'NotSupportedError');
  return source === undefined ? null : [source, true];
}
class Worker extends EventTarget {
  #thread = null; #port; #stop;
  constructor(scriptURL, options = undefined) {
    const prefix = "Failed to construct 'Worker'";
    requiredArguments(arguments.length, 1, { prefix });
    super();
    scriptURL = converters.USVString(scriptURL, { prefix, context: 'Argument 1' });
    const { name, type } = convertOptions(options, { prefix, context: 'Argument 2' });
    const url = URL.parse(scriptURL, scope?.base ?? require('internal/resolve').cwdURL());
    if (url === null) throw domException(`Failed to parse URL: ${scriptURL}`, 'SyntaxError');
    const entry = entryOf(url);
    if (entry === null) {
      // it stays a target for messages, which nobody reads
      const { port1, port2 } = new MessageChannel();
      port1.close(); port2.close();
      this.#port = port1;
      require('timers').setImmediate(() => this.dispatchEvent(errorEvent({ message: `Failed to fetch the worker script: ${url.href}` })));
      return;
    }
    const { Worker: Thread, kPublic, kWebWorker } = require('internal/worker');
    const thread = this.#thread = new Thread(entry[1] ? '' : entry[0], { name, eval: entry[1], [kWebWorker]: { url: url.href, name, type, source: entry[1] ? entry[0] : undefined } });
    this.#port = thread[kPublic];
    this.#stop = forward(this.#port, this);
    thread.on('error', (error) => this.dispatchEvent(errorEvent({ message: `${error?.message ?? error}`, error })));
  }
  static #check(o) { if (o === null || typeof o !== 'object' || !(#port in o)) throw new ERR_INVALID_THIS('Worker'); return o; }
  terminate() { Worker.#check(this); this.#stop?.(); this.#port.close(); this.#thread?.terminate(); }
  postMessage(message, transferOrOptions = undefined) {
    const options = { __proto__: null, prefix: "Failed to execute 'postMessage' on 'Worker'", context: 'Argument 2' };
    Worker.#check(this);
    requiredArguments(arguments.length, 1, options);
    this.#port.postMessage(message, transferOf(transferOrOptions, options));
  }
  [Symbol.for('nodejs.ref')]() { Worker.#check(this).#thread?.ref(); }
  [Symbol.for('nodejs.unref')]() { Worker.#check(this).#thread?.unref(); }
}
finish(Worker.prototype, 'Worker', ['terminate', 'postMessage']);
defineEventHandler(Worker.prototype, 'error');
for (const proto of [Worker.prototype, DedicatedWorkerGlobalScope.prototype]) for (const name of ['message', 'messageerror']) defineEventHandler(proto, name);

module.exports = { Worker, install, start };
