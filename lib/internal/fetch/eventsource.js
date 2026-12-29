'use strict';
// EventSource (https://html.spec.whatwg.org/multipage/server-sent-events.html), over fetch().
const { EventTarget, Event, defineEventHandler } = require('internal/event_target');
const { MessageEvent } = require('internal/worker/messaging');
const { URL } = require('internal/url');
const DOMException = require('internal/domexception');
const { needArgs, expose } = require('internal/fetch/headers');
const { mimeOf } = require('internal/fetch/body');
const { fetch } = require('internal/fetch/fetch');

let warned = false;
const CONNECTING = 0, OPEN = 1, CLOSED = 2;
class EventSource extends EventTarget {
  #url; #withCredentials; #state = CONNECTING; #delay = 3000; #lastEventId = ''; #abort = new AbortController(); #timer; #dispatcher;
  constructor(url, init = undefined) {
    needArgs('EventSource constructor', arguments.length, 1);
    super();
    if (!warned) { warned = true; process.emitWarning('EventSource is experimental, expect them to change at any time.', { code: 'UNDICI-ES' }); }
    try { this.#url = new URL(`${url}`); } catch (e) { throw new DOMException(`${e.message}`, 'SyntaxError'); }
    this.#withCredentials = Boolean(init?.withCredentials);
    this.#delay = init?.node?.reconnectionTime ?? this.#delay;
    this.#dispatcher = init?.node?.dispatcher || init?.dispatcher;
    this.#connect();
  }
  get url() { return this.#url.href; }
  get readyState() { return this.#state; }
  get withCredentials() { return this.#withCredentials; }
  close() { if (this.#state === CLOSED) return; this.#state = CLOSED; clearTimeout(this.#timer); this.#abort.abort(); }
  #fail() { if (this.#state === CLOSED) return; this.#state = CLOSED; this.dispatchEvent(new Event('error')); }
  async #connect() {
    const headers = { 'accept': 'text/event-stream', 'cache-control': 'no-cache' };
    if (this.#lastEventId !== '') headers['last-event-id'] = Buffer.from(this.#lastEventId).latin1Slice();
    let response;
    try { response = await fetch(this.#url, { headers, credentials: this.#withCredentials ? 'include' : 'same-origin', cache: 'no-store', dispatcher: this.#dispatcher, signal: this.#abort.signal }); } catch { this.#retry(); return; }
    if (this.#state === CLOSED) return;
    if (response.status !== 200 || mimeOf(response.headers)?.essence !== 'text/event-stream') { this.#abort.abort(); this.#fail(); return; }
    this.#state = OPEN;
    this.dispatchEvent(new Event('open'));
    try { await this.#read(response); } catch { /* the connection broke: try again */ }
    this.#retry();
  }
  #retry() {
    if (this.#state === CLOSED) return;
    this.#state = CONNECTING;
    this.dispatchEvent(new Event('error'));
    if (this.#state === CONNECTING) this.#timer = setTimeout(() => this.#connect(), this.#delay);
  }
  async #read(response) {
    const { origin } = new URL(response.url), decoder = new TextDecoder();
    let rest = '', data = [], type = '', id = this.#lastEventId;
    const line = (s) => {
      if (s === '') {
        this.#lastEventId = id;
        if (data.length > 0) this.dispatchEvent(new MessageEvent(type || 'message', { data: data.join('\n'), origin, lastEventId: id }));
        data = []; type = '';
        return;
      }
      const colon = s.indexOf(':'), field = colon === -1 ? s : s.slice(0, colon), value = colon === -1 ? '' : s.slice(colon + 1).replace(/^ /, '');
      if (field === 'data') data.push(value); else if (field === 'event') type = value; else if (field === 'id') { if (!value.includes('\0')) id = value; } else if (field === 'retry' && /^[0-9]+$/.test(value)) this.#delay = +value;
    };
    for await (const chunk of response.body ?? []) {
      rest += decoder.decode(chunk, { stream: true });
      // a \r at the end may be half of \r\n
      const parts = rest.split(/\r\n|\n|\r(?!$)/);
      rest = parts.pop();
      for (const s of parts) { line(s); if (this.#state === CLOSED) return; }
    }
    if (rest.endsWith('\r')) line(rest.slice(0, -1));
  }
}
for (const [name, value] of Object.entries({ CONNECTING, OPEN, CLOSED })) for (const o of [EventSource, EventSource.prototype]) Object.defineProperty(o, name, { __proto__: null, value, enumerable: true });
for (const name of ['open', 'message', 'error']) defineEventHandler(EventSource.prototype, name);
expose(EventSource, 'url', 'readyState', 'withCredentials', 'close');

module.exports = { EventSource };
