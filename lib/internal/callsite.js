'use strict';
// CallSite objects for Error.prepareStackTrace and Error.captureStackTrace.
const FUNC = 0, THIS = 1, NAME = 2, FILE = 3, LINE = 4, COLUMN = 5, FLAGS = 6, TEXT = 7, URL = 8, ORIGIN = 9, SIZE = 10;
const CONSTRUCT = 1, STRICT = 4, ASYNC = 8, NATIVE = 16, EVALUATED = 32, WHOLE = 64, TOPLEVEL = 128;
const types = require('util/types');
/** Places before the beginning, as a script with a negative offset has them, count as unknown. */
const positive = (n) => (n > 0 ? n : null);
class CallSite {
  #site;
  /** What functions in strict mode are called with is nobody's business, nor who called them. */
  #hidden;
  constructor(site = undefined, hidden) { this.#site = site; this.#hidden = hidden; }
  static is(v) { return #site in v; }
  getColumnNumber() { return positive(this.#site[COLUMN]); }
  getEnclosingColumnNumber() { const at = sys.functionStart(this.#site[FUNC]); return at ? positive(at[1]) : this.getColumnNumber(); }
  getEnclosingLineNumber() { const at = sys.functionStart(this.#site[FUNC]); return at ? positive(at[0]) : this.getLineNumber(); }
  getEvalOrigin() { return this.#site[ORIGIN] || undefined; }
  getFileName() { return this.#site[FILE] || (this.isEval() ? undefined : null); }
  getFunction() { return this.#hidden || this.#site[FLAGS] & WHOLE ? undefined : this.#site[FUNC]; }
  getFunctionName() { const name = this.#site[NAME]; return this.isEval() && (name === '' || name === 'anonymous') ? 'eval' : name || null; }
  getLineNumber() { return positive(this.#site[LINE]); }
  getMethodName() {
    const self = this.#site[THIS], func = this.#site[FUNC];
    return this.isToplevel() || typeof func !== 'function' ? null : sys.methodName(Object(self), func) || null;
  }
  getPosition() { return 0; }
  getPromiseIndex() { return null; }
  getScriptNameOrSourceURL() { return this.#site[URL] || this.getFileName(); }
  getScriptHash() { return ''; }
  getThis() { return this.#hidden ? undefined : this.#site[THIS]; }
  getTypeName() {
    const self = this.#site[THIS];
    if (this.isToplevel() || this.isConstructor()) return null;
    if (types.isProxy(self)) return 'Proxy';
    if (typeof self === 'function') { const name = Reflect.getOwnPropertyDescriptor(self, 'name')?.value; return typeof name === 'string' && name !== '' ? name : 'Function'; }
    return sys.constructorName(Object(self)) || 'Object';
  }
  isAsync() { return (this.#site[FLAGS] & ASYNC) !== 0; }
  isConstructor() { return (this.#site[FLAGS] & CONSTRUCT) !== 0; }
  isEval() { return (this.#site[FLAGS] & EVALUATED) !== 0; }
  isNative() { return false; }
  isPromiseAll() { return this.#site[TEXT].startsWith('async Promise.all '); }
  isToplevel() { return (this.#site[FLAGS] & TOPLEVEL) !== 0; }
  toString() { return this.#site[TEXT]; }
}
// The methods are V8's own there: fixed, and with its words for what is no CallSite.
const { is } = CallSite;
delete CallSite.is;
for (const name of Object.getOwnPropertyNames(CallSite.prototype)) {
  if (name === 'constructor') continue;
  const method = CallSite.prototype[name];
  const value = { [name]() {
    if (this === null || (typeof this !== 'object' && typeof this !== 'function') || types.isProxy(this)) throw new TypeError(`Method ${name} called on incompatible receiver ${types.isProxy(this) ? '#<Object>' : String(this)}`);
    if (!is(this)) throw new TypeError(`CallSite method ${name} expects CallSite as receiver`);
    return Reflect.apply(method, this, []);
  } }[name];
  Object.defineProperty(CallSite.prototype, name, { __proto__: null, value, writable: false, enumerable: false, configurable: false });
}
function toCallSites(raw) {
  const out = [];
  let hidden = false;
  for (let i = 0; i < raw.length; i += SIZE) {
    hidden ||= (raw[i + FLAGS] & (STRICT | NATIVE)) !== 0;
    out.push(new CallSite(raw.slice(i, i + SIZE), hidden));
  }
  return out;
}
/** Drops the frame of input at the REPL prompt and those below it, as the REPL does when it shows an error. */
function withoutPrompt(sites) {
  const end = sites.findLastIndex((site) => site.getFunctionName() === null && /^REPL\d+$/.test(site.getFileName()));
  return end === -1 ? sites : sites.slice(0, end);
}
/** Formats a trace: `custom` is Error.prepareStackTrace, if set; `head` is what comes before the frames; `arrays` the prototype of arrays in the realm of the error, if it is another one. */
function prepare(error, raw, custom, head, arrays) {
  const sites = withoutPrompt(toCallSites(raw));
  if (arrays) Object.setPrototypeOf(sites, arrays);
  return custom ? Reflect.apply(custom, Error, [error, sites]) : require('internal/source_map').prepare(head, sites);
}
module.exports = { toCallSites, prepare };
