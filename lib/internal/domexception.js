'use strict';
const { codes: { ERR_INVALID_THIS } } = require('internal/errors');
const names = ['IndexSizeError', 'DOMStringSizeError', 'HierarchyRequestError', 'WrongDocumentError', 'InvalidCharacterError', 'NoDataAllowedError', 'NoModificationAllowedError', 'NotFoundError', 'NotSupportedError', 'InUseAttributeError',
  'InvalidStateError', 'SyntaxError', 'InvalidModificationError', 'NamespaceError', 'InvalidAccessError', 'ValidationError', 'TypeMismatchError', 'SecurityError', 'NetworkError', 'AbortError', 'URLMismatchError', 'QuotaExceededError', 'TimeoutError', 'InvalidNodeTypeError', 'DataCloneError'];
const constName = (n) => ({ DOMStringSizeError: 'DOMSTRING_SIZE_ERR', IndexSizeError: 'INDEX_SIZE_ERR', InUseAttributeError: 'INUSE_ATTRIBUTE_ERR', URLMismatchError: 'URL_MISMATCH_ERR' })[n] ??
  `${n.replace(/Error$/, '').replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}_ERR`;
const codeOf = new Map(names.map((n, i) => [n, i + 1]));

const { markTransferMode, kClone, kDeserialize } = require('internal/worker/js_transferable');
class DOMException {
  #name; #message;
  constructor(message = '', options = 'Error') {
    let name = 'Error', cause, hasCause = false;
    if (options !== null && typeof options === 'object') {
      name = 'name' in options ? `${options.name}` : 'Error';
      if ('cause' in options) { cause = options.cause; hasCause = true; }
    } else name = `${options}`;
    this.#message = `${message}`;
    this.#name = name;
    markTransferMode(this, true, false);
    // An own stack, as for errors, whose header shows the name given.
    const holder = {};
    Error.captureStackTrace(holder, new.target);
    const header = `${name === 'Error' ? 'Error' : name}${this.#message ? `: ${this.#message}` : ''}`;
    Object.defineProperty(this, 'stack', { __proto__: null, value: header + holder.stack.replace(/^[^]*?(?=\n    at |$)/, ''), writable: true, configurable: true, enumerable: false });
    if (hasCause) Object.defineProperty(this, 'cause', { __proto__: null, value: cause, writable: true, configurable: true, enumerable: false });
  }
  [kClone]() { return { data: { message: this.#message, name: this.#name, stack: this.stack, cause: this.cause, hasCause: Object.hasOwn(this, 'cause') }, deserializeInfo: 'internal/domexception:DOMException' }; }
  [kDeserialize](d) {
    this.#message = d.message; this.#name = d.name; this.stack = d.stack;
    if (d.hasCause) Object.defineProperty(this, 'cause', { __proto__: null, value: d.cause, writable: true, configurable: true, enumerable: false });
  }
  static #check(o) { if (!(#name in o)) throw new ERR_INVALID_THIS('DOMException'); }
  get name() { DOMException.#check(this); return this.#name; }
  get message() { DOMException.#check(this); return this.#message; }
  get code() { DOMException.#check(this); return this.#name === 'QuotaExceededError' ? 22 : codeOf.get(this.#name) ?? 0; }
}
Object.setPrototypeOf(DOMException.prototype, Error.prototype);
Object.defineProperties(DOMException.prototype, {
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'DOMException' },
  name: { __proto__: null, enumerable: true }, message: { __proto__: null, enumerable: true }, code: { __proto__: null, enumerable: true },
});
for (const [n, value] of codeOf) {
  const d = { __proto__: null, enumerable: true, value };
  Object.defineProperty(DOMException, constName(n), d);
  Object.defineProperty(DOMException.prototype, constName(n), d);
}
for (const k of [kClone, kDeserialize]) Object.defineProperty(DOMException.prototype, k, { enumerable: false });
module.exports = DOMException;
