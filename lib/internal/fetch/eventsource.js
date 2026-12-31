'use strict';
// EventSource (https://html.spec.whatwg.org/multipage/server-sent-events.html), over a request of fetch.
const { EventTarget, Event } = require('internal/event_target');
const { MessageEvent } = require('internal/worker/messaging');
const { URL } = require('internal/url');
const DOMException = require('internal/domexception');
const { HeaderList, needArgs, toInteger, toDictionary, wrongThis, expose } = require('internal/fetch/headers');
const { defineHandlers } = require('internal/fetch/events');
const { mimeOf } = require('internal/fetch/body');
const { dispatcherOf } = require('internal/fetch/dispatcher');
const { load, Flight, timingFrom } = require('internal/fetch/fetch');
const { markTransferMode } = require('internal/worker/js_transferable');

let warned = false;
const CONNECTING = 0, OPEN = 1, CLOSED = 2;
let own;
class EventSource extends EventTarget {
  #url; #withCredentials; #state = CONNECTING; #delay; #lastEventId = ''; #flight = null; #timer; #dispatcher;
  static { own = (e) => { if (e === null || typeof e !== 'object' || !(#url in e)) throw wrongThis(); return e; }; }
  constructor(url, init = undefined) {
    super();
    markTransferMode(this, false, false);
    needArgs('EventSource constructor', arguments.length, 1);
    if (!warned) { warned = true; process.emitWarning('EventSource is experimental, expect them to change at any time.', { code: 'UNDICI-ES' }); }
    url = `${url}`.toWellFormed();
    init = toDictionary('EventSource constructor', init);
    const { reconnectionTime = 3000, dispatcher } = toDictionary('EventSource constructor', init?.node) ?? {};
    this.#delay = toInteger(reconnectionTime, 32);
    this.#dispatcher = dispatcherOf(dispatcher || init?.dispatcher);
    try { this.#url = new URL(url); } catch (e) { throw new DOMException(e, 'SyntaxError'); }
    this.#withCredentials = Boolean(init?.withCredentials);
    this.#connect();
  }
  get readyState() { return own(this).#state; }
  get url() { return own(this).#url.href; }
  get withCredentials() { return own(this).#withCredentials; }
  close() { if (own(this).#state === CLOSED) return; this.#state = CLOSED; clearTimeout(this.#timer); this.#flight?.abort(); }
  #fail() { if (this.#state === CLOSED) return; this.close(); this.dispatchEvent(new Event('error')); }
  async #connect() {
    const headerList = new HeaderList(), flight = this.#flight = new Flight(this.#dispatcher);
    headerList.append('Accept', 'text/event-stream');
    const id = Buffer.from(this.#lastEventId).latin1Slice();
    if (id !== '' && !/[^\t\x20-\x7e\x80-\xff]/.test(id)) headerList.append('last-event-id', id);
    let answer;
    try {
      answer = await load(flight, {
        method: 'GET', url: this.#url, headerList, body: null, mode: 'cors', credentials: this.#withCredentials ? 'include' : 'same-origin', useURLCredentials: true, cache: 'no-store', redirect: 'follow', referrer: 'about:client', referrerPolicy: '',
      }, timingFrom(performance.now()));
    } catch { this.#retry(); return; }
    if (this.#state === CLOSED) return;
    if (answer.status !== 200 || mimeOf(answer.headerList)?.essence !== 'text/event-stream') { this.#fail(); return; }
    this.#state = OPEN;
    this.dispatchEvent(new Event('open'));
    if (this.#state === CLOSED) return;
    try { if (!await this.#read(answer)) { this.#fail(); return; } } catch { /* the connection broke: try again */ }
    this.#retry();
  }
  #retry() {
    if (this.#state === CLOSED) return;
    this.#state = CONNECTING;
    this.dispatchEvent(new Event('error'));
    if (this.#state === CONNECTING) this.#timer = setTimeout(() => this.#connect(), Math.min(this.#delay, 2147483647)).unref();
  }
  /** Reads the events of an answer. False if one is larger than the dispatcher allows. */
  async #read({ url, body }) {
    const { origin } = new URL(url), decoder = new TextDecoder(), most = this.#dispatcher.eventSourceOptions?.maxEventSize ?? require('buffer').kStringMaxLength;
    const mostLines = Math.min(131072, Math.max(1024, Math.floor(most / 128)));
    let rest = [], size = 0, half = false, data = [], bytes = 0, type = '', id = this.#lastEventId;
    /** Takes in a line; false if the event gets too large. */
    const line = (s) => {
      if (s === '') {
        this.#lastEventId = id;
        if (data.length > 0) this.dispatchEvent(new MessageEvent(type || 'message', { data: data.join('\n'), origin, lastEventId: id }));
        data = []; type = ''; bytes = 0;
        return true;
      }
      const colon = s.indexOf(':'), field = colon === -1 ? s : s.slice(0, colon), value = colon === -1 ? '' : s.slice(s[colon + 1] === ' ' ? colon + 2 : colon + 1);
      if (field === 'data') { bytes += Buffer.byteLength(value) + (data.length > 0 ? 1 : 0); data.push(value); } else if (field === 'event') type = value; else if (field === 'id') { if (!value.includes('\0')) id = value; } else if (field === 'retry' && /^[0-9]+$/.test(value)) this.#delay = +value;
      return most <= 0 || (bytes + type.length <= most && data.length <= mostLines);
    };
    for await (const chunk of body?.stream ?? []) {
      let text = decoder.decode(chunk, { stream: true });
      if (half && text !== '') { half = false; if (text[0] === '\n') text = text.slice(1); }
      if (text === '') continue;
      half = text.endsWith('\r'); // the \n that may follow belongs to it
      const parts = text.split(/\r\n|\n|\r/), last = parts.pop();
      for (const part of parts) {
        const fits = line(rest.length === 0 ? part : rest.join('') + part);
        rest = []; size = 0;
        if (this.#state === CLOSED) return true;
        if (!fits) return false;
      }
      if (last !== '') { rest.push(last); size += last.length; if (most > 0 && size > most + 7) return false; }
    }
    return true;
  }
}
defineHandlers(EventSource, own, 'open', 'message', 'error');
for (const [name, value] of Object.entries({ CONNECTING, OPEN, CLOSED })) for (const o of [EventSource, EventSource.prototype]) Object.defineProperty(o, name, { __proto__: null, value, enumerable: true });
expose(EventSource, 'url', 'readyState', 'withCredentials', 'close');

module.exports = { EventSource };
