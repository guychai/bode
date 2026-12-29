'use strict';
// Dispatchers: what programs that use the package undici give to fetch(), WebSocket and EventSource (a proxy, a mock, an agent of
// their own), for one request or, over a symbol, for all. An object with dispatch(options, handler), as of undici 8.
const EventEmitter = require('events');
const DOMException = require('internal/domexception');

const kGlobal = Symbol.for('undici.globalDispatcher.2');
const text = (v) => (typeof v === 'string' ? v : Buffer.isBuffer(v) ? v.latin1Slice() : `${v}`);

/** The dispatcher that a request asks for, or that is set for all; undefined for our own connections. */
function dispatcherOf(own) {
  const dispatcher = own === undefined ? globalThis[kGlobal] : own;
  if (dispatcher || (own === undefined && dispatcher === undefined)) return dispatcher;
  const { AssertionError } = require('assert');
  throw new AssertionError({ message: 'The expression evaluated to a falsy value:\n\n  assert(dispatcher)\n', actual: dispatcher, expected: true, operator: '==' });
}

/** The head of an answer as rawHeaders has it: name, value, name, value ... */
function flat(controller, headers) {
  const raw = controller?.rawHeaders ?? [], out = [];
  const add = (name, value) => { for (const v of Array.isArray(value) ? value : [value]) out.push(text(name), text(v)); };
  if (Array.isArray(raw)) for (let i = 0; i < raw.length; i += 2) add(raw[i], raw[i + 1]);
  else for (const [name, value] of Object.entries(headers ?? {})) add(name, value);
  return out;
}

/** Sends a request through a dispatcher. Emits what a ClientRequest does: 'response', 'upgrade', 'error' and 'close'. */
class Dispatched extends EventEmitter {
  #controller; #message; #over = false; #reason;
  start(dispatcher, options) {
    const failed = (err) => this.#fail(err);
    try {
      dispatcher.dispatch(options, {
        body: null, abort: null,
        onRequestStart: (controller) => { this.#controller = controller; if (this.#over) controller.abort(this.#reason); },
        onResponseStarted() { /* nothing to do */ },
        onResponseStart: (controller, status, headers, statusText) => { if (status >= 200 && !this.#over) this.emit('response', this.#answer(controller, status, statusText, headers)); },
        onResponseData: (controller, chunk) => { if (this.#message?.destroyed === false && !this.#message.push(chunk)) controller.pause(); },
        onResponseEnd: () => { this.#end(); this.#message?.push(null); },
        onResponseError: (controller, err) => failed(err),
        onRequestUpgrade: (controller, status, headers, socket) => {
          if (status !== 101 || this.#over) return false;
          this.#end();
          this.emit('upgrade', this.#answer(controller, status, '', headers), socket, Buffer.alloc(0));
          return true;
        },
      });
    } catch (err) { failed(err); }
  }
  #answer(controller, status, statusText, headers) {
    const { Readable } = require('stream'), rawHeaders = flat(controller, headers), list = { __proto__: null };
    for (let i = 0; i < rawHeaders.length; i += 2) { const k = rawHeaders[i].toLowerCase(); list[k] = k in list ? `${list[k]}, ${rawHeaders[i + 1]}` : rawHeaders[i + 1]; }
    const message = this.#message = new Readable({ read() { controller.resume?.(); }, destroy: (err, callback) => { this.destroy(err); callback(err); } });
    return Object.assign(message, { statusCode: status, statusMessage: statusText ?? '', rawHeaders, headers: list });
  }
  #end() { if (this.#over) return false; this.#over = true; this.emit('close'); return true; }
  #fail(err) { if (!this.#end()) return; if (this.#message) this.#message.destroy(err); else this.emit('error', err); }
  destroy(reason) {
    if (this.#over) return;
    this.#reason = reason ?? new DOMException('The operation was aborted.', 'AbortError');
    const message = this.#message;
    this.#end();
    this.#controller?.abort(this.#reason);
    if (message) message.destroy(reason); else if (reason) this.emit('error', reason);
  }
}

module.exports = { dispatcherOf, Dispatched };
