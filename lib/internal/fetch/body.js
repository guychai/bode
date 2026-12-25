'use strict';
// Bodies of requests and responses. One is { stream, source, length }: `source` is kept while the
// body can be produced again, which a redirect may need.
const { Blob, isBlob } = require('internal/blob');
const { isFormData, FormData, encodeMultipart, parseMultipart } = require('internal/fetch/formdata');
const { MIMEType } = require('internal/mime');
const { URLSearchParams } = require('internal/url');
const { ReadableStream, isReadableStream } = require('internal/webstreams/readable');
const { isDisturbed } = require('internal/streams/utils');
const { fail, wrongThis } = require('internal/fetch/headers');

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
  const it = iterable[Symbol.asyncIterator]();
  return new ReadableStream({
    type: 'bytes',
    async pull(controller) {
      const { value, done } = await it.next();
      if (done) { controller.close(); controller.byobRequest?.respond(0); return; }
      const chunk = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(ArrayBuffer.isView(value) ? value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) : value);
      if (chunk.byteLength > 0) controller.enqueue(chunk);
    },
    async cancel(reason) { await it.return?.(reason); },
  });
}

/** Makes a body of a BodyInit; { body, type } with the content type it implies. */
function extract(value, where) {
  let type = null, source = null, length = null, stream;
  if (isReadableStream(value)) {
    if (isDisturbed(value) || value.locked) throw fail(where, 'Response body object should not be disturbed or locked');
    stream = value;
  } else if (isBlob(value)) { source = value; length = value.size; type = value.type || null; } else if (isFormData(value)) ({ blob: source, type, blob: { size: length } } = encodeMultipart(value));
  else if (value instanceof URLSearchParams) { source = value.toString(); type = 'application/x-www-form-urlencoded;charset=UTF-8'; } else if (ArrayBuffer.isView(value)) source = new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  else if (value !== null && typeof value === 'object' && ['ArrayBuffer', 'SharedArrayBuffer'].includes(sys.kindOf(value))) source = new Uint8Array(value.slice(0));
  else if (value !== null && typeof value === 'object' && typeof value[Symbol.asyncIterator] === 'function') stream = fromIterable(value);
  else { source = `${value}`.toWellFormed(); type = 'text/plain;charset=UTF-8'; }
  if (source !== null) length ??= typeof source === 'string' ? Buffer.byteLength(source) : source.byteLength;
  return { body: { stream: stream ?? streamOf(source), source, length }, type };
}

function clone(body) {
  const [a, b] = body.stream.tee();
  body.stream = a;
  return { stream: b, source: body.source, length: body.length };
}

/** All bytes of a stream, as one Uint8Array. */
async function readAll(stream) {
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
  return out;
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
    arrayBuffer: (bytes) => bytes.buffer,
    blob: (bytes, s) => new Blob([bytes], { type: mimeOf(s.headerList)?.toString() ?? '' }),
    bytes: (bytes) => bytes,
    formData: (bytes, s) => parseForm(bytes, mimeOf(s.headerList)),
    json: (bytes) => JSON.parse(utf8(bytes)),
    text: utf8,
  };
  const unusable = ({ body }) => body !== null && (isDisturbed(body.stream) || body.stream.locked);
  // made on first use, when a program may have replaced Object.keys
  const names = [];
  for (const k in converters) names.push(k);
  const members = Object.fromEntries(names.map((k) => [k, { [k]() {
    let s;
    try { s = stateOf(this); } catch { return Promise.reject(wrongThis()); }
    if (unusable(s)) return Promise.reject(new TypeError('Body is unusable: Body has already been read'));
    return (async () => converters[k](s.body === null ? new Uint8Array(0) : await readAll(s.body.stream), s))();
  } }[k]]));
  members.textStream = { textStream() {
    const s = stateOf(this);
    if (unusable(s)) throw new TypeError('Body is unusable: Body has already been read');
    if (s.body === null) return new ReadableStream({ start(controller) { controller.close(); } });
    return s.body.stream.pipeThrough(new (require('stream/web').TextDecoderStream)('UTF-8'));
  } }.textStream;
  for (const k in members) Object.defineProperty(C.prototype, k, { __proto__: null, value: members[k], writable: true, enumerable: true, configurable: true });
  const getters = Object.getOwnPropertyDescriptors({
    get body() { return stateOf(this).body?.stream ?? null; },
    get bodyUsed() { const { body } = stateOf(this); return body !== null && isDisturbed(body.stream); },
  });
  Object.defineProperties(C.prototype, getters);
  return unusable;
}

module.exports = { extract, clone, mixBody, mimeOf };
