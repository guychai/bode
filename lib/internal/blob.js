'use strict';
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE, ERR_INVALID_THIS, ERR_MISSING_ARGS } } = require('internal/errors');
const { customInspectSymbol: custom, kEnumerableProperty, kEmptyObject, randomBelow, tooDeep } = require('internal/util');
const { markTransferMode, kClone, kDeserialize } = require('internal/worker/js_transferable');

// A blob is a list of parts that never change: { bytes, start, length } in memory, or
// { path, start, length, size, mtime } for a file, which must still be what it was when it is read.
const CHUNK = 65536;
const INTERNAL = Symbol('internal');
let stateOf, fileOf;
const isBlob = (o) => stateOf(o) !== undefined;
const isAnyBuffer = (v) => v !== null && typeof v === 'object' && /ArrayBuffer$/.test(sys.kindOf(v));
const disallowed = /[^\u{0020}-\u{007E}]/u;
const cleanType = (type) => { type = `${type}`; return disallowed.test(type) ? '' : type.toLowerCase(); };
const textOf = (v, context) => (typeof v === 'string' ? v : require('internal/webidl').converters.DOMString(v, { __proto__: null, context }));
const inspect = (name, data, depth, options) => `${name} ${require('internal/inspect').inspect(data, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;

function unreadable() { return new DOMException('The blob could not be read', 'NotReadableError'); }
/** Yields the bytes of a blob in views; a file that has changed since fails. */
function* chunksOf({ parts }) {
  const fs = require('fs');
  for (const p of parts) {
    if (p.bytes) {
      if (p.length > 0) yield p.bytes.subarray(p.start, p.start + p.length); // whole, as in Node
      continue;
    }
    let at = 0;
    do {
      let chunk, n;
      try {
        const st = fs.statSync(p.path);
        if (st.size !== p.size || st.mtimeMs !== p.mtime) throw unreadable();
        if (p.length === 0) break;
        const fd = fs.openSync(p.path);
        try { chunk = new Uint8Array(Math.min(CHUNK, p.length - at)); n = fs.readSync(fd, chunk, 0, chunk.length, p.start + at); } finally { fs.closeSync(fd); }
      } catch { throw unreadable(); }
      if (n === 0) throw unreadable();
      at += n;
      yield chunk.subarray(0, n);
    } while (at < p.length);
  }
}
/** All bytes of a blob, in a buffer of their own. */
function readAllSync(s) {
  const out = new Uint8Array(s.size);
  let at = 0;
  for (const chunk of chunksOf(s)) { out.set(chunk, at); at += chunk.length; }
  return out;
}
/** Comes back in a later turn of the event loop. */
const later = () => new Promise((resolve) => { require('timers').setImmediate(resolve); });
/** The same without holding up the program for a large file: a chunk in each turn, so that one that changes meanwhile fails, as in Node. */
async function readAll(s) {
  if (!s.parts.some((p) => p.path !== undefined)) return readAllSync(s);
  const out = new Uint8Array(s.size), chunks = chunksOf(s);
  for (let at = 0; ;) {
    await later();
    const { value, done } = chunks.next();
    if (done) return out;
    out.set(value, at);
    at += value.length;
  }
}
const view = (buffer, start, length) => { const bytes = new Uint8Array(buffer, start, length).slice(); return { bytes, start: 0, length }; };

class Blob {
  #s;
  static { stateOf = (o) => (o !== null && typeof o === 'object' && #s in o ? o.#s : undefined); }
  constructor(sources = [], options = undefined) {
    markTransferMode(this, true, false);
    if (sources === INTERNAL) { this.#s = options; return; }
    let iterate;
    if (sources === null || (typeof sources !== 'object' && typeof sources !== 'function') || typeof (iterate = sources[Symbol.iterator]) !== 'function') {
      throw Object.assign(new TypeError('Value cannot be converted to sequence.'), { code: 'ERR_INVALID_ARG_TYPE' });
    }
    const list = [];
    for (const s of { [Symbol.iterator]: () => Reflect.apply(iterate, sources, []) }) list.push(isBlob(s) || isAnyBuffer(s) || ArrayBuffer.isView(s) ? s : textOf(s, `Value[${list.length}]`));
    if (options != null && typeof options !== 'object' && typeof options !== 'function') throw new ERR_INVALID_ARG_TYPE('options', 'a dictionary', options);
    let { endings = 'transparent', type = '' } = options ?? kEmptyObject;
    endings = `${endings}`;
    if (endings !== 'transparent' && endings !== 'native') throw new ERR_INVALID_ARG_VALUE('options.endings', endings);
    const parts = [];
    for (const s of list) {
      if (isBlob(s)) parts.push(...stateOf(s).parts);
      else if (ArrayBuffer.isView(s)) parts.push(view(s.buffer, s.byteOffset, s.byteLength));
      else if (typeof s === 'object') parts.push(view(s, 0, s.byteLength));
      else { const bytes = new Uint8Array(sys.encode((endings === 'native' ? s.replace(/\r\n|\r/g, '\n') : s).toWellFormed(), 0)); parts.push({ bytes, start: 0, length: bytes.length }); }
    }
    this.#s = { parts, size: parts.reduce((n, p) => n + p.length, 0), type: cleanType(type) };
  }
  static #check(b) { const s = stateOf(b); if (!s) throw new ERR_INVALID_THIS('Blob'); return s; }
  get type() { return Blob.#check(this).type; }
  get size() { return Blob.#check(this).size; }
  slice(start = 0, end = undefined, contentType = '') {
    const { parts, size } = Blob.#check(this);
    const integer = require('internal/webidl').converters['long long'];
    const within = (v) => (v < 0 ? Math.max(size + v, 0) : Math.min(v, size));
    start = integer(start, { __proto__: null, context: 'start', clamp: true });
    end = end === undefined ? size : integer(end, { __proto__: null, context: 'end', clamp: true });
    start = within(start);
    end = Math.max(start, within(end));
    const out = [];
    let at = 0;
    for (const p of parts) {
      const from = Math.max(start, at), to = Math.min(end, at + p.length);
      if (from < to) out.push({ ...p, start: p.start + from - at, length: to - from });
      at += p.length;
    }
    return new Blob(INTERNAL, { parts: out, size: end - start, type: cleanType(contentType) });
  }
  static async #read(blob, as) { return as(await readAll(Blob.#check(blob))); }
  arrayBuffer() { return Blob.#read(this, (b) => b.buffer); }
  text() { return Blob.#read(this, (b) => sys.decode(b, 0, 0, b.length).replace(/^\ufeff/, '')); }
  bytes() { return Blob.#read(this, (b) => b); }
  stream() {
    const s = Blob.#check(this), chunks = chunksOf(s), files = s.parts.some((p) => p.path !== undefined);
    let cancelled = false;
    return new (require('stream/web').ReadableStream)({
      type: 'bytes',
      // What is in memory is there at once, so that who writes it on has the first chunk before the next turn of the event loop: a request goes out together with
      // its body. Between two chunks there is a turn. As in Node one is read ahead.
      async pull(c) {
        if (files) await later();
        while (!cancelled) {
          const { value, done } = chunks.next();
          if (done) { c.close(); c.byobRequest?.respond(0); return; }
          c.enqueue(value.slice());
          await later();
          if (c.desiredSize < 0) return;
        }
      },
      cancel() { cancelled = true; chunks.return(); },
    }, { highWaterMark: 0 });
  }
  textStream() { Blob.#check(this); return this.stream().pipeThrough(new (require('stream/web').TextDecoderStream)()); }
  [custom](depth, options) { return depth < 0 ? tooDeep(this, options) : inspect('Blob', { size: this.size, type: this.type }, depth, options); }
  [kClone]() {
    const s = this.#s;
    if (s.parts.some((p) => p.path !== undefined)) throw new ERR_INVALID_STATE.TypeError('File-backed Blobs are not cloneable');
    const parts = s.parts.map((p) => ({ bytes: p.bytes.slice(p.start, p.start + p.length), start: 0, length: p.length })); // without the rest of its buffer
    return { data: { ...s, parts }, deserializeInfo: 'internal/blob:ClonedBlob' };
  }
  [kDeserialize](data) { this.#s = data; }
}
Object.defineProperties(Blob.prototype, {
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'Blob' },
  ...Object.fromEntries(['size', 'type', 'slice', 'stream', 'textStream', 'text', 'arrayBuffer', 'bytes'].map((n) => [n, kEnumerableProperty])),
});

class File extends Blob {
  #f;
  static { fileOf = (o) => (o !== null && typeof o === 'object' && #f in o ? o.#f : undefined); }
  constructor(bits, name, options = kEmptyObject) {
    if (arguments.length < 2) throw new ERR_MISSING_ARGS('fileBits', 'fileName');
    super(bits, options);
    if (bits === INTERNAL) { this.#f = name; return; }
    let { lastModified } = options ?? kEmptyObject;
    if (lastModified === undefined) lastModified = Date.now(); else { lastModified = +lastModified; if (Number.isNaN(lastModified)) lastModified = 0; }
    this.#f = { name: `${name}`.toWellFormed(), lastModified };
  }
  static #check(o) { const f = fileOf(o); if (!f) throw new ERR_INVALID_THIS('File'); return f; }
  get name() { return File.#check(this).name; }
  get lastModified() { return File.#check(this).lastModified; }
  [custom](depth, options) { return depth < 0 ? tooDeep(this, options) : inspect('File', { size: this.size, type: this.type, ...this.#f }, depth, options); }
  [kClone]() { const { data } = super[kClone](); return { data: { ...data, ...this.#f }, deserializeInfo: 'internal/blob:ClonedFile' }; }
  [kDeserialize]({ name, lastModified, ...rest }) { super[kDeserialize](rest); this.#f = { name, lastModified }; }
}
Object.defineProperties(File.prototype, { name: kEnumerableProperty, lastModified: kEnumerableProperty, [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'File' } });

// what a message makes before it knows the contents
function ClonedBlob() { return new Blob(INTERNAL); }
ClonedBlob.prototype = Blob.prototype;
function ClonedFile() { return new File(INTERNAL, undefined); }
ClonedFile.prototype = File.prototype;

/** A blob over a file, read when needed. */
function blobFromFile(path, type) {
  const st = require('fs').statSync(path);
  return new Blob(INTERNAL, { parts: [{ path, start: 0, length: st.size, size: st.size, mtime: st.mtimeMs }], size: st.size, type: cleanType(type) });
}

const store = new Map();
/** The key in `store` that a URL means, whatever its query and fragment. */
function entryOf(url) {
  url = `${url}`;
  try { url = new URL(url); } catch { return undefined; }
  return url.protocol === 'blob:' ? `blob:${url.pathname}` : undefined;
}
module.exports = {
  Blob, File, ClonedBlob, ClonedFile, isBlob, blobFromFile, readBlobSync: (blob) => readAllSync(stateOf(blob)), typeOfBlob: (blob) => stateOf(blob).type, chunksOf: (blob) => chunksOf(stateOf(blob)),
  createObjectURL(obj) {
    if (!isBlob(obj)) throw new ERR_INVALID_ARG_TYPE('obj', 'Blob', obj);
    const hex = () => randomBelow(2 ** 32).toString(16).padStart(8, '0');
    const h = hex() + hex() + hex() + hex();
    const id = `blob:nodedata:${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`;
    store.set(id, obj);
    return id;
  },
  revokeObjectURL(url) { store.delete(entryOf(url)); },
  resolveObjectURL(url) { return store.get(entryOf(url)); },
};
