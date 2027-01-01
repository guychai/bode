'use strict';
// Bodies of requests and responses. One is { stream, source, length }: `source` is kept while the
// body can be produced again, which a redirect may need.
const { Blob, isBlob } = require('internal/blob');
const { isFormData, FormData, encodeMultipart, parseMultipart } = require('internal/fetch/formdata');
const { MIMEType } = require('internal/mime');
const { URLSearchParams } = require('internal/url');
const { ReadableStream, isReadableStream } = require('internal/webstreams/readable');
const { isDisturbed } = require('internal/streams/utils');
const { domString, wrongThis } = require('internal/fetch/headers');

/** A byte stream of the source, which is not read before it is asked for. */
function streamOf(source) {
  if (isBlob(source)) return source.stream();
  return new ReadableStream({
    type: 'bytes',
    pull(controller) {
      const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source;
      if (bytes.byteLength > 0) controller.enqueue(new Uint8Array(bytes)); // a copy: the reader may transfer it away
      controller.close();
      controller.byobRequest?.respond(0);
    },
  });
}
function fromIterable(iterable) {
  const reader = ReadableStream.from(iterable).getReader();
  let cancelled = false;
  return new ReadableStream({
    async pull(controller) {
      // (a pull that gives nothing is not followed by another)
      for (;;) {
        const { value, done } = await reader.read();
        if (cancelled) return;
        if (done) { controller.close(); return; }
        const chunk = sys.kindOf(value) === 'Uint8Array' ? value : Buffer.from(value);
        if (chunk.byteLength > 0) { controller.enqueue(chunk); return; }
      }
    },
    cancel(reason) { cancelled = true; return reader.cancel(reason); },
  }, { highWaterMark: 0 });
}

/** A body whose stream is made when somebody asks for it: most responses of a server are sent without one. */
class Body {
  #stream;
  constructor(stream, source, length) { this.#stream = stream ?? null; this.source = source; this.length = length; }
  get stream() { return this.#stream ??= streamOf(this.source); }
  set stream(stream) { this.#stream = stream; }
  /** Whether nobody can have read it yet, as it has no stream. */
  get fresh() { return this.#stream === null; }
}

/** WebIDL's BufferSource: neither shared memory nor views of it. */
const isBufferSource = (v) => v !== null && typeof v === 'object' && sys.kindOf(ArrayBuffer.isView(v) ? v.buffer : v) === 'ArrayBuffer';
/** Makes a body of a BodyInit; { body, type } with the content type it implies. */
function extract(value, where, keepalive = false) {
  let type = null, source = null, length = null, stream;
  if (isReadableStream(value)) {
    if (keepalive) throw new TypeError('keepalive');
    if (isDisturbed(value) || value.locked) throw new TypeError('Response body object should not be disturbed or locked');
    stream = value;
  } else if (isBlob(value)) { source = value; length = value.size; type = value.type || null; } else if (isFormData(value)) { const form = encodeMultipart(value); source = value; ({ type, length } = form); stream = streamOf(form.bytes); }
  else if (value instanceof URLSearchParams) { source = value.toString(); type = 'application/x-www-form-urlencoded;charset=UTF-8'; }
  else if (isBufferSource(value)) {
    const view = ArrayBuffer.isView(value), buffer = view ? value.buffer : value, at = view ? value.byteOffset : 0;
    source = buffer.detached ? new Uint8Array(0) : new Uint8Array(buffer.slice(at, at + value.byteLength));
  }
  else if (typeof value?.[Symbol.asyncIterator] === 'function') { if (keepalive) throw new TypeError('keepalive'); stream = fromIterable(value); }
  else { source = domString(where, value, 'body').toWellFormed(); type = 'text/plain;charset=UTF-8'; }
  if (source !== null) length ??= typeof source === 'string' ? Buffer.byteLength(source) : source.byteLength;
  if (isBlob(source)) stream ??= streamOf(source);
  return { body: new Body(stream, source, length), type };
}

function clone(body) {
  const [a, b] = body.stream.tee();
  body.stream = a;
  return { stream: b, source: body.source, length: body.length };
}

/** All bytes of a stream as one Uint8Array, and what `convert` makes of them: in the same turn, so that who waits for a body goes on when Node does. */
async function readAll(stream, convert) {
  const reader = stream.getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (sys.kindOf(value) !== 'Uint8Array') { const e = new TypeError('Received non-Uint8Array chunk'); reader.cancel(e).catch(() => {}); throw e; }
    chunks.push(value);
    size += value.byteLength;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return convert(out);
}

const utf8 = (bytes) => new TextDecoder().decode(bytes);
/** The MIME type of the Content-Type header or null; a parameter of an earlier value of the header carries over. */
function mimeOf(headers) {
  const value = headers.get('content-type');
  if (value === null) return null;
  let found = null;
  for (const part of value.match(/(?:[^,"]|"(?:[^"\\]|\\.)*"?)+/g) ?? []) {
    let m;
    try { m = new MIMEType(part.trim()); } catch { continue; }
    if (m.essence === '*/*') continue;
    if (found !== null && found.essence === m.essence && !m.params.has('charset') && found.params.has('charset')) m.params.set('charset', found.params.get('charset'));
    found = m;
  }
  return found;
}
function parseForm(bytes, mime) {
  if (mime?.essence === 'multipart/form-data') return parseMultipart(bytes, mime.params.get('boundary'));
  if (mime?.essence === 'application/x-www-form-urlencoded') { const form = new FormData(); for (const [k, v] of new URLSearchParams(`&${new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)}`)) form.append(k, v); return form; }
  throw new TypeError('Content-Type was not one of "multipart/form-data" or "application/x-www-form-urlencoded".');
}

/** Adds the Body mixin to a class; `stateOf(object)` gives { body, headerList } or throws. */
function mixBody(C, stateOf) {
  const converters = {
    __proto__: null,
    blob: (bytes, s) => new Blob([bytes], { type: mimeOf(s.headerList)?.toString() ?? '' }),
    arrayBuffer: (bytes) => bytes.buffer,
    text: utf8,
    json: (bytes) => JSON.parse(utf8(bytes)),
    formData: (bytes, s) => parseForm(bytes, mimeOf(s.headerList)),
    bytes: (bytes) => bytes,
  };
  const unusable = ({ body }) => body !== null && !body.fresh && (isDisturbed(body.stream) || body.stream.locked);
  // made on first use, when a program may have replaced Object.keys
  const names = [];
  for (const k in converters) names.push(k);
  const members = Object.fromEntries(names.map((k) => [k, { [k]() {
    let s;
    try { s = stateOf(this); } catch { return Promise.reject(wrongThis()); }
    if (unusable(s)) return Promise.reject(new TypeError('Body is unusable: Body has already been read'));
    const convert = (bytes) => converters[k](bytes, s);
    return s.body === null ? (async () => convert(new Uint8Array(0)))() : readAll(s.body.stream, convert);
  } }[k]]));
  members.textStream = { textStream() {
    const s = stateOf(this);
    if (unusable(s)) throw new TypeError('Body is unusable: Body has already been read');
    if (s.body === null) return new ReadableStream({ start(controller) { controller.close(); } });
    return s.body.stream.pipeThrough(new (require('stream/web').TextDecoderStream)('UTF-8'));
  } }.textStream;
  for (const k of Object.keys(members)) Object.defineProperty(C.prototype, k, { __proto__: null, value: members[k], writable: true, enumerable: true, configurable: true });
  return unusable;
}
const isUsed = ({ body }) => body !== null && !body.fresh && isDisturbed(body.stream);

module.exports = { extract, isBufferSource, clone, mixBody, isUsed, mimeOf };
