'use strict';
const { codes: { ERR_ENCODING_INVALID_ENCODED_DATA, ERR_ENCODING_NOT_SUPPORTED, ERR_INVALID_ARG_TYPE, ERR_INVALID_THIS } } = require('internal/errors');
const { validateObject, validateString } = require('internal/validators');
const { customInspectSymbol: inspectCustom } = require('internal/util');

const labels = new Map();
for (const [name, list] of Object.entries({
  'utf-8': 'unicode-1-1-utf-8 unicode11utf8 unicode20utf8 utf-8 utf8 x-unicode20utf8',
  'utf-16le': 'csunicode iso-10646-ucs-2 ucs-2 unicode unicodefeff utf-16 utf-16le',
  'utf-16be': 'unicodefffe utf-16be',
  'windows-1252': 'ansi_x3.4-1968 ascii cp1252 cp819 csisolatin1 ibm819 iso-8859-1 iso-ir-100 iso8859-1 iso88591 iso_8859-1 iso_8859-1:1987 l1 latin1 us-ascii windows-1252 x-cp1252',
})) for (const l of list.split(' ')) labels.set(l, name);
const singleByte = require('internal/encoding_tables');
for (const name in singleByte) for (const l of singleByte[name][0].split(' ')) labels.set(l, name);
labels.set('x-user-defined', 'x-user-defined');
const multiByte = {
  __proto__: null,
  'big5': 'big5 big5-hkscs cn-big5 csbig5 x-x-big5',
  'euc-jp': 'cseucpkdfmtjapanese euc-jp x-euc-jp',
  'euc-kr': 'cseuckr csksc56011987 euc-kr iso-ir-149 korean ks_c_5601-1987 ks_c_5601-1989 ksc5601 ksc_5601 windows-949',
  'gb18030': 'gb18030',
  'gbk': 'chinese csgb2312 csiso58gb231280 gb2312 gb_2312 gb_2312-80 gbk iso-ir-58 x-gbk',
  'iso-2022-jp': 'csiso2022jp iso-2022-jp',
  'shift_jis': 'csshiftjis ms932 ms_kanji shift-jis shift_jis sjis windows-31j x-sjis',
};
for (const name in multiByte) for (const l of multiByte[name].split(' ')) labels.set(l, name);
const tables = new Map();
/** The characters of bytes 0x80 to 0xff in a single-byte encoding. */
function tableOf(name) {
  let t = tables.get(name);
  if (t === undefined) {
    const spec = name === 'x-user-defined' ? 'f780-f7ff' : name === 'iso-8859-8-i' ? singleByte['iso-8859-8'][1] : singleByte[name][1];
    const hex = (s) => parseInt(s, 16);
    t = spec.split(' ').map((r) => { if (r === '.') return '\ufffd'; const [a, b = a] = r.split('-'); return String.fromCharCode(...Array.from({ length: hex(b) - hex(a) + 1 }, (_, i) => hex(a) + i)); }).join('');
    tables.set(name, t);
  }
  return t;
}
const win1252 = '\u20AC\x81\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\x8D\u017D\x8F\x90\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\x9D\u017E\u0178';

const bytesProto = Uint8Array.prototype;
const counts = new Uint32Array(2); // read and written
class TextEncoder {
  #encoding = 'utf-8';
  get encoding() { return this.#encoding; }
  #check() {} // only an instance has it
  encode(input = '') { this.#check(); return sys.encodeNew(bytesProto, typeof input === 'string' ? input : `${input}`); }
  encodeInto(src, dest) {
    validateString(src, 'src');
    if (!dest || sys.kindOf(dest) !== 'Uint8Array') throw new ERR_INVALID_ARG_TYPE('dest', 'Uint8Array', dest);
    this.#check();
    sys.encodeSome(dest, src, counts);
    return { read: counts[0], written: counts[1] };
  }
  [inspectCustom](depth, opts) {
    const { inspect } = require('internal/inspect');
    if (typeof depth === 'number' && depth < 0) return this;
    const ctor = function() {};
    Object.defineProperty(ctor, 'name', { value: 'TextEncoder' });
    const obj = Object.create({ constructor: ctor });
    obj.encoding = this.#encoding;
    return inspect(obj, opts);
  }
}
Object.defineProperties(TextEncoder.prototype, {
  encode: { __proto__: null, enumerable: true }, encodeInto: { __proto__: null, enumerable: true }, encoding: { __proto__: null, enumerable: true },
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'TextEncoder' },
});

const viewOf = (input, encoding, stream) => {
  if ((ArrayBuffer.isView(input) ? input.buffer : input)?.detached) return new Uint8Array(0);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  const k = input !== null && typeof input === 'object' ? sys.kindOf(input) : '';
  if (k === 'ArrayBuffer' || k === 'SharedArrayBuffer') return new Uint8Array(input);
  // Node decodes some encodings in JavaScript, the others are natives with messages of their own
  if (encoding === 'utf-8' ? stream : !/^(utf-16|gb|big5|euc-|shift_jis|iso-2022)/.test(encoding)) throw new ERR_INVALID_ARG_TYPE('input', ['ArrayBuffer', 'ArrayBufferView'], input);
  throw Object.assign(new TypeError(`The "${encoding === 'utf-8' ? 'list' : 'input'}" argument must be an instance of SharedArrayBuffer, ArrayBuffer or ArrayBufferView.`), { code: 'ERR_INVALID_ARG_TYPE' });
};
/** Length of the incomplete UTF-8 sequence that `b` ends with. */
function utf8Tail(b) {
  for (let back = 1; back <= 3 && back <= b.length; back++) {
    const c = b[b.length - back];
    if (c < 0x80) return 0;
    if (c >= 0xc0) {
      const need = c >= 0xf5 || c < 0xc2 ? 0 : c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2;
      if (need <= back) return 0;
      if (back > 1) {
        const d = b[b.length - back + 1];
        const lo = c === 0xe0 ? 0xa0 : c === 0xf0 ? 0x90 : 0x80, hi = c === 0xed ? 0x9f : c === 0xf4 ? 0x8f : 0xbf;
        if (d < lo || d > hi) return 0;
      }
      return back;
    }
  }
  return 0;
}
class TextDecoder {
  #whole; // UTF-8, and nothing is left over from a stream
  #encoding; #fatal; #ignoreBOM; #pending = []; #bomSeen = false; #inStream = false; #legacy;
  constructor(encoding = 'utf-8', options = {}) {
    const label = `${encoding}`.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '').toLowerCase();
    if (options !== null && options !== undefined) validateObject(options, 'options', 6);
    const enc = labels.get(label);
    if (enc === undefined) throw new ERR_ENCODING_NOT_SUPPORTED(`${encoding}`);
    this.#encoding = enc;
    this.#whole = enc === 'utf-8';
    this.#fatal = Boolean(options?.fatal);
    this.#ignoreBOM = Boolean(options?.ignoreBOM);
  }
  static #check(o) { if (o === null || typeof o !== 'object' || !(#encoding in o)) throw new ERR_INVALID_THIS('TextDecoder'); }
  decode(input = undefined, options = undefined) {
    TextDecoder.#check(this);
    if (options === undefined && this.#whole && input !== undefined) {
      const text = sys.decodeAll(input, this.#fatal, this.#ignoreBOM);
      if (text !== undefined) return text;
    }
    let bytes = input === undefined ? new Uint8Array(0) : viewOf(input, this.#encoding, Boolean(options?.stream));
    if (options !== null && options !== undefined) validateObject(options, 'options', 6);
    const stream = Boolean(options?.stream);
    if (this.#pending.length > 0) {
      const joined = new Uint8Array(this.#pending.length + bytes.length);
      joined.set(this.#pending);
      joined.set(bytes, this.#pending.length);
      bytes = joined;
      this.#pending = [];
    }
    const fail = () => { this.#pending = []; this.#bomSeen = false; throw Object.assign(new TypeError(`The encoded data was not valid for encoding ${this.#encoding}`), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' }); };
    let text;
    const enc = this.#encoding;
    if (enc === 'utf-8') {
      this.#whole = !stream;
      if (stream) {
        const tail = utf8Tail(bytes);
        if (tail > 0) { this.#pending = [...bytes.subarray(bytes.length - tail)]; bytes = bytes.subarray(0, bytes.length - tail); }
      }
      if (this.#fatal && !sys.isUtf8(bytes)) fail();
      text = sys.decode(bytes, 0, 0, bytes.length);
    } else if (enc === 'windows-1252') {
      text = sys.decode(bytes, 1, 0, bytes.length).replace(/[\x80-\x9f]/g, (c) => win1252[c.charCodeAt(0) - 128]);
    } else if (enc in multiByte) {
      this.#legacy ??= new (require('internal/encoding_multibyte').Decoder)(enc);
      const r = this.#legacy.decode(bytes, stream);
      if (r.rest > 0) this.#pending = [...bytes.subarray(bytes.length - r.rest)];
      if (r.bad && this.#fatal) { this.#legacy = undefined; fail(); }
      text = r.text;
    } else if (enc !== 'utf-16le' && enc !== 'utf-16be') {
      const table = tableOf(enc);
      text = sys.decode(bytes, 1, 0, bytes.length).replace(/[\x80-\xff]/g, (c) => table[c.charCodeAt(0) - 128]);
      if (this.#fatal && text.includes('\ufffd')) fail();
    } else {
      let keep = bytes.length & 1;
      const even = bytes.length - keep;
      const be = enc === 'utf-16be' ? 1 : 0;
      const unitAt = (i) => (be ? (bytes[i] << 8) | bytes[i + 1] : bytes[i] | (bytes[i + 1] << 8));
      if (stream && even >= 2 && (unitAt(even - 2) & 0xfc00) === 0xd800) keep += 2;
      if (stream) this.#pending = [...bytes.subarray(bytes.length - keep)];
      let units = bytes.subarray(0, stream ? bytes.length - keep : even);
      if (be) { units = units.slice(); for (let i = 0; i < units.length; i += 2) { const t = units[i]; units[i] = units[i + 1]; units[i + 1] = t; } }
      text = sys.decode(units, 3, 0, units.length);
      if (this.#fatal && (!text.isWellFormed() || (!stream && keep))) fail();
      text = text.toWellFormed();
      // (a byte that is left over and half a pair before it are one error)
      if (!stream && keep && !(even >= 2 && (unitAt(even - 2) & 0xfc00) === 0xd800)) text += '\ufffd';
    }
    if (!this.#bomSeen && text.length > 0) {
      if (!this.#ignoreBOM && enc.startsWith('utf-') && text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      this.#bomSeen = true;
    }
    if (!stream) this.#bomSeen = false;
    return text;
  }
  get encoding() { TextDecoder.#check(this); return this.#encoding; }
  get fatal() { TextDecoder.#check(this); return this.#fatal; }
  get ignoreBOM() { TextDecoder.#check(this); return this.#ignoreBOM; }
  [inspectCustom](depth, opts) {
    TextDecoder.#check(this);
    const { inspect } = require('internal/inspect');
    if (typeof depth === 'number' && depth < 0) return require('internal/util').tooDeep(this, opts);
    const { encoding, fatal, ignoreBOM } = this;
    const hidden = opts.showHidden ? { [Symbol('flags')]: (fatal ? 2 : 0) | (ignoreBOM ? 4 : 0), [Symbol('handle')]: undefined } : null;
    const shown = Object.create(TextDecoder.prototype, Object.getOwnPropertyDescriptors({ encoding, fatal, ignoreBOM, ...hidden }));
    return inspect(shown, { customInspect: false }); // (with none of the options that were asked for, as in Node)
  }
}
Object.defineProperties(TextDecoder.prototype, {
  decode: { __proto__: null, enumerable: true }, encoding: { __proto__: null, enumerable: true }, fatal: { __proto__: null, enumerable: true }, ignoreBOM: { __proto__: null, enumerable: true },
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'TextDecoder' },
});
module.exports = { TextEncoder, TextDecoder, getEncodingFromLabel: (l) => labels.get(l) };
