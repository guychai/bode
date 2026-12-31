'use strict';
const { codes: { ERR_INVALID_MIME_SYNTAX } } = require('internal/errors');
const badToken = /[^!#$%&'*+\-.^_`|~A-Za-z0-9]/;
const badQuoted = /[^\t\u0020-\u007E\u0080-\u00FF]/;
const trimEnd = (s) => { let to = s.length; while (to > 0 && '\r\n\t '.includes(s[to - 1])) to--; return s.slice(0, to); };
function parseTypeAndSubtype(str) {
  let pos = str.search(/[^\r\n\t ]/);
  if (pos === -1) pos = 0;
  const slash = str.indexOf('/', pos);
  const type = slash === -1 ? str.slice(pos) : str.slice(pos, slash);
  const bad = type.search(badToken);
  if (type === '' || bad !== -1 || slash === -1) throw new ERR_INVALID_MIME_SYNTAX('type', str, bad);
  pos = slash + 1;
  const semi = str.indexOf(';', pos);
  const subtype = trimEnd(str.slice(pos, semi === -1 ? undefined : semi));
  const bad2 = subtype.search(badToken);
  if (subtype === '' || bad2 !== -1) throw new ERR_INVALID_MIME_SYNTAX('subtype', str, bad2);
  return [type.toLowerCase(), subtype.toLowerCase(), semi === -1 ? str.length : semi + 1];
}
const encodeValue = (v) => (v.length === 0 ? '""' : badToken.test(v) ? `"${v.replace(/[\\"]/g, '\\$&')}"` : v);
/** Names are the same in any case of ASCII letters. */
const lower = (name) => `${name}`.replace(/[A-Z]+/g, (s) => s.toLowerCase());
let parseInto;
class MIMEParams {
  #data = new Map();
  static { parseInto = (p, str) => p.#parse(str); }
  delete(name) { this.#data.delete(lower(name)); }
  get(name) { return this.#data.get(lower(name)) ?? null; }
  has(name) { return this.#data.has(lower(name)); }
  set(name, value) {
    name = `${name}`; value = `${value}`;
    const bad = name.search(badToken);
    if (name.length === 0 || bad !== -1) throw new ERR_INVALID_MIME_SYNTAX('parameter name', name, bad);
    const bad2 = value.search(badQuoted);
    if (bad2 !== -1) throw new ERR_INVALID_MIME_SYNTAX('parameter value', value, bad2);
    this.#data.set(lower(name), value);
  }
  *entries() { yield* this.#data.entries(); }
  *keys() { yield* this.#data.keys(); }
  *values() { yield* this.#data.values(); }
  toString() { let out = ''; for (const [k, v] of this.#data) out += `${out ? ';' : ''}${k}=${encodeValue(v)}`; return out; }
  #parse(str) {
    str = trimEnd(str);
    let pos = 0;
    while (pos < str.length) {
      while (/[\r\n\t ]/.test(str[pos] ?? '')) pos++;
      const m = /[;=]|$/.exec(str.slice(pos));
      const name = str.slice(pos, pos + m.index).toLowerCase();
      pos += m.index;
      if (str[pos] !== '=') { pos++; continue; }
      pos++;
      let value;
      if (str[pos] === '"') {
        pos++;
        value = '';
        while (pos < str.length && str[pos] !== '"') { if (str[pos] === '\\' && pos + 1 < str.length) pos++; value += str[pos++]; }
        const semi = str.indexOf(';', pos);
        pos = semi === -1 ? str.length : semi + 1;
      } else {
        const semi = str.indexOf(';', pos);
        const end = semi === -1 ? str.length : semi;
        value = trimEnd(str.slice(pos, end));
        pos = end + 1;
        if (value === '') continue;
      }
      if (name !== '' && !badToken.test(name) && !badQuoted.test(value) && !this.has(name)) this.#data.set(name, value);
    }
  }
}
Object.defineProperty(MIMEParams.prototype, Symbol.iterator, { __proto__: null, configurable: true, writable: true, enumerable: false, value: MIMEParams.prototype.entries });
MIMEParams.prototype.toJSON = MIMEParams.prototype.toString;
Object.defineProperties(MIMEParams.prototype, { toJSON: { enumerable: false } });
class MIMEType {
  #type; #subtype; #params;
  constructor(string, more = undefined) {
    if (more !== undefined && more !== null) throw new (require('internal/errors').codes.ERR_ILLEGAL_CONSTRUCTOR)();
    string = `${string}`;
    const [type, subtype, at] = parseTypeAndSubtype(string);
    this.#type = type; this.#subtype = subtype;
    this.#params = new MIMEParams();
    parseInto(this.#params, string.slice(at));
  }
  /** The type `string` names, or null if it is malformed. */
  static parse(string) { try { return new MIMEType(string); } catch (err) { if (err.code === 'ERR_INVALID_MIME_SYNTAX') return null; throw err; } }
  get type() { return this.#type; }
  set type(v) { v = `${v}`; const bad = v.search(badToken); if (v.length === 0 || bad !== -1) throw new ERR_INVALID_MIME_SYNTAX('type', v, bad); this.#type = v.toLowerCase(); }
  get subtype() { return this.#subtype; }
  set subtype(v) { v = `${v}`; const bad = v.search(badToken); if (v.length === 0 || bad !== -1) throw new ERR_INVALID_MIME_SYNTAX('subtype', v, bad); this.#subtype = v.toLowerCase(); }
  get essence() { return `${this.#type}/${this.#subtype}`; }
  get params() { return this.#params; }
  toString() { const p = this.#params.toString(); return `${this.#type}/${this.#subtype}${p ? `;${p}` : ''}`; }
}
Object.defineProperty(MIMEType.prototype, 'toJSON', { __proto__: null, configurable: true, writable: true, enumerable: false, value: MIMEType.prototype.toString });
module.exports = { MIMEType, MIMEParams };
