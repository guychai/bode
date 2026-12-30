'use strict';
// node:inspector. The protocol itself is in internal/inspector.
const { codes: { ERR_INSPECTOR_ALREADY_ACTIVATED, ERR_INSPECTOR_ALREADY_CONNECTED, ERR_INSPECTOR_CLOSED, ERR_INSPECTOR_COMMAND, ERR_INSPECTOR_NOT_AVAILABLE, ERR_INSPECTOR_NOT_CONNECTED, ERR_INSPECTOR_NOT_ACTIVE, ERR_INSPECTOR_NOT_WORKER } } = require('internal/errors');
const { getOption } = require('internal/options');
const EventEmitter = require('events');
const { validateFunction, validateInt32, validateObject, validateString } = require('internal/validators');
const { isMainThread } = require('internal/worker').settledState();
const server = require('internal/inspector/server');
const { emitProtocolEvent, putNetworkResource } = require('internal/inspector/network');
const checkPermission = (what = 'Connect') => require('internal/process/permission').check('inspector', what);

class Session extends EventEmitter {
  #connection = null; #nextId = 1; #callbacks = new Map();

  connect() {
    if (this.#connection) throw new ERR_INSPECTOR_ALREADY_CONNECTED('The inspector session');
    checkPermission();
    const { InspectorSession } = require('internal/inspector/agent');
    this.#connection = new InspectorSession((text) => this.#onMessage(text));
  }
  connectToMainThread() {
    if (isMainThread) throw new ERR_INSPECTOR_NOT_WORKER();
    if (this.#connection) throw new ERR_INSPECTOR_ALREADY_CONNECTED('The inspector session');
    checkPermission();
    if (getOption('--process-timeout')) throw new ERR_INSPECTOR_NOT_AVAILABLE('Sessions cannot be connected to the main thread when --process-timeout is used');
    this.#connection = require('internal/inspector/bridge').connectToMainThread((text) => queueMicrotask(() => this.#onMessage(text)));
  }
  #onMessage(text) {
    const message = JSON.parse(text);
    try {
      if (message.id) {
        const callback = this.#callbacks.get(message.id);
        this.#callbacks.delete(message.id);
        if (callback === undefined) return;
        if (message.error) callback(new ERR_INSPECTOR_COMMAND(message.error.code, message.error.message)); else callback(null, message.result);
      } else {
        this.emit(message.method, message);
        this.emit('inspectorNotification', message);
      }
    } catch (err) { process.emitWarning(err); }
  }
  post(method, params, callback) {
    validateString(method, 'method');
    if (!callback && typeof params === 'function') { callback = params; params = null; }
    if (params) validateObject(params, 'params');
    if (callback) validateFunction(callback, 'callback');
    if (!this.#connection) throw new ERR_INSPECTOR_NOT_CONNECTED();
    const id = this.#nextId++, message = { id, method };
    if (params) message.params = params;
    if (callback) this.#callbacks.set(id, callback);
    this.#connection.dispatch(JSON.stringify(message));
  }
  disconnect() {
    if (!this.#connection) return;
    this.#connection.disconnect();
    this.#connection = null;
    for (const callback of this.#callbacks.values()) process.nextTick(callback, new ERR_INSPECTOR_CLOSED());
    this.#callbacks.clear();
    this.#nextId = 1;
  }
}

const isLoopback = (host) => /^(?:127\.\d+\.\d+\.\d+|localhost|\[?::1\]?|\[?0:0:0:0:0:0:0:1\]?)$/i.test(host.toLowerCase());
function inspectorOpen(port, host, wait) {
  if (server.isListening()) throw new ERR_INSPECTOR_ALREADY_ACTIVATED();
  // a number that needs more than 16 bits is the only thing that is refused; what is no port at all counts for none
  if (Number.isInteger(port) && port >= 0 && port <= 0xffffffff) validateInt32(port, 'port', 0, 65535); else port = undefined;
  checkPermission('StartIoThread');
  if (getOption('--process-timeout')) throw new ERR_INSPECTOR_NOT_AVAILABLE('The inspector cannot be activated when --process-timeout is used');
  if (host && !isLoopback(host)) process.emitWarning('Binding the inspector to a public IP with an open port is insecure, as it allows external hosts to connect to the inspector and perform a remote code execution attack. Documentation can be found at https://nodejs.org/api/cli.html#--inspecthostport', 'SecurityWarning');
  server.open(port, typeof host === 'string' ? host : undefined);
  if (wait) require('internal/inspector/agent').waitForDebugger();
  return { __proto__: null, [Symbol.dispose]() { server.close(); } };
}
function inspectorWaitForDebugger() { if (!require('internal/inspector/agent').waitForDebugger()) throw new ERR_INSPECTOR_NOT_ACTIVE(); }

function broadcast(name, params = {}) {
  validateObject(params, 'params');
  emitProtocolEvent(name, params);
}
const emitters = (domain, names) => Object.fromEntries(names.map((name) => [name, { [name]: (params) => broadcast(`${domain}.${name}`, params) }[name]]));

module.exports = {
  open: inspectorOpen, close: { _debugEnd() { server.close(); } }._debugEnd, url: { url: () => server.url() }.url, waitForDebugger: inspectorWaitForDebugger,
  console: require('internal/inspector/console').console, Session,
  Network: emitters('Network', ['requestWillBeSent', 'responseReceived', 'loadingFinished', 'loadingFailed', 'dataSent', 'dataReceived', 'webSocketCreated', 'webSocketClosed', 'webSocketHandshakeResponseReceived']),
  NetworkResources: {
    put(url, data) {
      if (!getOption('--experimental-inspector-network-resource')) { process.emitWarning('The --experimental-inspector-network-resource option is not enabled. Please enable it to use the putNetworkResource function'); return; }
      validateString(url, 'url');
      validateString(data, 'data');
      putNetworkResource(url, data);
    },
  },
  DOMStorage: emitters('DOMStorage', ['domStorageItemAdded', 'domStorageItemRemoved', 'domStorageItemUpdated', 'domStorageItemsCleared', 'registerStorage']),
};
