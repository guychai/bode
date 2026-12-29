'use strict';
// CallSite objects for Error.prepareStackTrace and Error.captureStackTrace.
const FUNC = 0, THIS = 1, NAME = 2, FILE = 3, LINE = 4, COLUMN = 5, FLAGS = 6, TEXT = 7, URL = 8, ORIGIN = 9, SIZE = 10;
const CONSTRUCT = 1, STRICT = 4, ASYNC = 8, EVALUATED = 32;
/** The name under which `self` has the function: `name` if that is right, or else the only property that holds it. */
function methodName(self, func, name) {
  const holds = (o, k) => { const d = Reflect.getOwnPropertyDescriptor(o, k); return d !== undefined && (d.value === func || d.get === func || d.set === func); };
  const plain = name?.replace(/^(?:[gs]et |.*\.)/, '');
  let found = null;
  for (let o = self; o !== null; o = Object.getPrototypeOf(o)) {
    if (types.isProxy(o)) return null;
    if (plain && holds(o, plain)) return plain;
  }
  for (let o = self; o !== null; o = Object.getPrototypeOf(o)) {
    for (const k of Object.getOwnPropertyNames(o)) if (holds(o, k)) { if (found !== null) return null; found = k; }
  }
  return found;
}
const types = require('util/types');
class CallSite {
  #site;
  constructor(site) { this.#site = site; }
  getColumnNumber() { return this.#site[COLUMN] || null; }
  getEnclosingColumnNumber() { return sys.functionStart(this.#site[FUNC])?.[1] ?? this.getColumnNumber(); }
  getEnclosingLineNumber() { return sys.functionStart(this.#site[FUNC])?.[0] ?? this.getLineNumber(); }
  getEvalOrigin() { return this.#site[ORIGIN] || undefined; }
  getFileName() { return this.#site[FILE] || (this.isEval() ? undefined : null); }
  getFunction() { return this.#site[FLAGS] & STRICT ? undefined : this.#site[FUNC]; }
  getFunctionName() { const name = this.#site[NAME]; return this.isEval() && (name === '' || name === 'anonymous') ? 'eval' : name || null; }
  getLineNumber() { return this.#site[LINE] || null; }
  getMethodName() {
    const self = this.#site[THIS], func = this.#site[FUNC];
    return this.isToplevel() || typeof func !== 'function' ? null : methodName(Object(self), func, this.#site[NAME]);
  }
  getPosition() { return 0; }
  getPromiseIndex() { return null; }
  getScriptNameOrSourceURL() { return this.#site[URL] || this.getFileName(); }
  getScriptHash() { return ''; }
  getThis() { return this.#site[FLAGS] & STRICT ? undefined : this.#site[THIS]; }
  getTypeName() {
    const self = this.#site[THIS];
    if (self == null || self === globalThis) return null;
    if (types.isProxy(self)) return 'Proxy';
    if (typeof self === 'function') { const name = Reflect.getOwnPropertyDescriptor(self, 'name')?.value; return typeof name === 'string' && name !== '' ? name : 'Function'; }
    // its `constructor` is a getter
    if (Object.getPrototypeOf(self) === require('internal/modules/cjs/loader').Module?.prototype) return 'Module';
    return sys.constructorName(Object(self)) || 'Object';
  }
  isAsync() { return (this.#site[FLAGS] & ASYNC) !== 0; }
  isConstructor() { return (this.#site[FLAGS] & CONSTRUCT) !== 0; }
  isEval() { return (this.#site[FLAGS] & EVALUATED) !== 0; }
  isNative() { return false; }
  isPromiseAll() { return this.#site[TEXT].startsWith('async Promise.all '); }
  isToplevel() { const self = this.#site[THIS]; return self == null || self === globalThis; }
  toString() { return this.#site[TEXT]; }
}
const toCallSites = (raw) => { const out = []; for (let i = 0; i < raw.length; i += SIZE) out.push(new CallSite(raw.slice(i, i + SIZE))); return out; };
/** Drops the frame of input at the REPL prompt and those below it, as the REPL does when it shows an error. */
function withoutPrompt(sites) {
  const end = sites.findLastIndex((site) => site.getFunctionName() === null && /^REPL\d+$/.test(site.getFileName()));
  return end === -1 ? sites : sites.slice(0, end);
}
/** Formats a trace: `custom` is Error.prepareStackTrace, if set; `head` is what comes before the frames. */
function prepare(error, raw, custom, head) {
  const sites = withoutPrompt(toCallSites(raw));
  return custom ? Reflect.apply(custom, Error, [error, sites]) : require('internal/source_map').prepare(head, sites);
}
module.exports = { toCallSites, prepare };
