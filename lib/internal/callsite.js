'use strict';
// CallSite objects for Error.prepareStackTrace and Error.captureStackTrace.
const FUNC = 0, THIS = 1, NAME = 2, FILE = 3, LINE = 4, COLUMN = 5, FLAGS = 6, TEXT = 7;
const CONSTRUCT = 1, TOP = 2, STRICT = 4, ASYNC = 8, NATIVE = 16;
class CallSite {
  #site;
  constructor(site) { this.#site = site; }
  getColumnNumber() { return this.#site[COLUMN] || null; }
  getEnclosingColumnNumber() { return sys.functionStart(this.#site[FUNC])?.[1] ?? this.getColumnNumber(); }
  getEnclosingLineNumber() { return sys.functionStart(this.#site[FUNC])?.[0] ?? this.getLineNumber(); }
  getEvalOrigin() { return undefined; }
  getFileName() { return this.#site[FILE] || null; }
  getFunction() { return this.#site[FLAGS] & STRICT ? undefined : this.#site[FUNC]; }
  getFunctionName() { return this.#site[NAME] || (/^(?:async |new )?(?:[\w$.]+\.)?eval \(/.test(this.#site[TEXT]) ? 'eval' : null); }
  getLineNumber() { return this.#site[LINE] || null; }
  getMethodName() {
    const { [THIS]: self, [NAME]: name, [FLAGS]: flags } = this.#site;
    return flags & (TOP | CONSTRUCT) || !name || self === null || typeof self !== 'object' ? null : name in self ? name : null;
  }
  getPosition() { return 0; }
  getPromiseIndex() { return null; }
  getScriptNameOrSourceURL() { return this.#site[FILE]; }
  getScriptHash() { return ''; }
  getThis() { return this.#site[FLAGS] & STRICT ? undefined : this.#site[THIS]; }
  getTypeName() { const self = this.#site[THIS]; return self == null || self === globalThis ? null : sys.constructorName(Object(self)) || 'Object'; }
  isAsync() { return (this.#site[FLAGS] & ASYNC) !== 0; }
  isConstructor() { return (this.#site[FLAGS] & CONSTRUCT) !== 0; }
  isEval() { return false; }
  isNative() { return (this.#site[FLAGS] & NATIVE) !== 0; }
  isPromiseAll() { return this.#site[TEXT].startsWith('async Promise.all '); }
  isToplevel() { const self = this.#site[THIS]; return self == null || self === globalThis; }
  toString() { return this.#site[TEXT]; }
}
const toCallSites = (raw) => { const out = []; for (let i = 0; i < raw.length; i += 8) out.push(new CallSite(raw.slice(i, i + 8))); return out; };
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
