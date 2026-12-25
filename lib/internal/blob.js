'use strict';
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_THIS, ERR_MISSING_ARGS, ERR_INVALID_FILE_URL_PATH } } = require('internal/errors');
const { validateObject } = require('internal/validators');
const { customInspectSymbol: custom, kEnumerableProperty } = require('internal/util');
void ERR_INVALID_FILE_URL_PATH;
const { markTransferMode, kClone, kDeserialize } = require('internal/worker/js_transferable');
let bytesOf;
class Blob {
  #bytes; #type;
  static { bytesOf = (b) => (b !== null && typeof b === 'object' && #bytes in b ? b.#bytes : undefined); }
  constructor(sources = [], options = {}) {
    if (sources === null || typeof sources[Symbol.iterator] !== 'function' || typeof sources === 'string') throw new ERR_INVALID_ARG_TYPE('sources', 'a sequence', sources);
    validateObject(options, 'options', 6);
    const { endings = 'transparent' } = options ?? {};
    let { type = '' } = options ?? {};
    if (`${endings}` !== 'transparent' && `${endings}` !== 'native') throw new (require('internal/errors').codes.ERR_INVALID_ARG_VALUE)('options.endings', endings);
    const parts = [];
    for (const s of sources) {
      const own = bytesOf(s);
      if (own) parts.push(own);
      else if (ArrayBuffer.isView(s)) parts.push(new Uint8Array(s.buffer.slice(s.byteOffset, s.byteOffset + s.byteLength)));
      else if (s !== null && typeof s === 'object' && /ArrayBuffer$/.test(sys.kindOf(s))) parts.push(new Uint8Array(s.slice(0)));
      else { let text = `${s}`; if (`${endings}` === 'native') text = text.replace(/\r\n|\r/g, '\n'); parts.push(new Uint8Array(sys.encode(text.toWellFormed(), 0))); }
    }
    const total = parts.reduce((a, b) => a + b.length, 0);
    this.#bytes = new Uint8Array(total);
    let at = 0;
    for (const p of parts) { this.#bytes.set(p, at); at += p.length; }
    type = `${type}`;
    markTransferMode(this, true, false);
    this.#type = /[^\u{0020}-\u{007E}]/u.test(type) ? '' : type.toLowerCase();
  }
  static #check(b) { if (!bytesOf(b)) throw new ERR_INVALID_THIS('Blob'); return b.#bytes; }
  get type() { Blob.#check(this); return this.#type; }
  get size() { return Blob.#check(this).length; }
  slice(start = 0, end = this.size, contentType = '') {
    const bytes = Blob.#check(this);
    const clamp = (v) => { v = Math.trunc(Number(v)) || 0; return v < 0 ? Math.max(bytes.length + v, 0) : Math.min(v, bytes.length); };
    const s = clamp(start), e = clamp(end);
    return new Blob([bytes.subarray(s, Math.max(s, e))], { type: contentType });
  }
  arrayBuffer() { if (!bytesOf(this)) return Promise.reject(new ERR_INVALID_THIS('Blob')); return Promise.resolve(this.#bytes.slice().buffer); }
  bytes() { if (!bytesOf(this)) return Promise.reject(new ERR_INVALID_THIS('Blob')); return Promise.resolve(this.#bytes.slice()); }
  async text() { if (!bytesOf(this)) throw new ERR_INVALID_THIS('Blob'); return sys.decode(this.#bytes, 0, 0, this.#bytes.length).replace(/^\ufeff/, ''); }
  stream() { const bytes = Blob.#check(this).slice(); return new ReadableStream({ type: 'bytes', pull(c) { if (bytes.length) c.enqueue(bytes); c.close(); } }); }
  [kClone]() { return { data: { bytes: Blob.#check(this), type: this.#type }, deserializeInfo: 'internal/blob:Blob' }; }
  [kDeserialize]({ bytes, type }) { this.#bytes = bytes; this.#type = type; }
  [custom](depth, options) { if (depth < 0) return this; return `${this.constructor.name} ${require('internal/inspect').inspect({ size: this.size, type: this.type }, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`; }
}
Object.defineProperties(Blob.prototype, { [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'Blob' }, size: kEnumerableProperty, type: kEnumerableProperty, slice: kEnumerableProperty, stream: kEnumerableProperty, text: kEnumerableProperty, arrayBuffer: kEnumerableProperty, bytes: kEnumerableProperty });
class File extends Blob {
  #name; #lastModified;
  constructor(bits, name, options = {}) {
    if (arguments.length < 2) throw new ERR_MISSING_ARGS('fileBits', 'fileName');
    super(bits, options);
    this.#name = `${name}`.toWellFormed();
    this.#lastModified = options?.lastModified !== undefined ? Number(options.lastModified) || 0 : Date.now();
  }
  [kClone]() { const { data } = super[kClone](); return { data: { ...data, name: this.#name, lastModified: this.#lastModified }, deserializeInfo: 'internal/blob:ClonedFile' }; }
  [kDeserialize](data) { super[kDeserialize](data); this.#name = data.name; this.#lastModified = data.lastModified; }
  get name() { if (!(#name in this)) throw new ERR_INVALID_THIS('File'); return this.#name; }
  get lastModified() { if (!(#name in this)) throw new ERR_INVALID_THIS('File'); return this.#lastModified; }
}
Object.defineProperties(File.prototype, { name: kEnumerableProperty, lastModified: kEnumerableProperty, [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'File' } });
function ClonedFile() { return new File([], ''); }
ClonedFile.prototype = File.prototype;
const store = new Map();
let nextId = 1;
module.exports = {
  Blob, File, ClonedFile,
  createObjectURL(obj) { if (!bytesOf(obj)) throw new ERR_INVALID_ARG_TYPE('obj', 'Blob', obj); const id = `blob:nodedata:${`${nextId++}`.padStart(8, '0')}-0000-4000-8000-000000000000`; store.set(id, obj); return id; },
  revokeObjectURL(url) { store.delete(`${url}`); },
  resolveObjectURL(url) { return store.get(`${url}`); },
};
