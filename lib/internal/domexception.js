'use strict';
const { codes: { ERR_INVALID_THIS } } = require('internal/errors');
const names = ['IndexSizeError', 'DOMStringSizeError', 'HierarchyRequestError', 'WrongDocumentError', 'InvalidCharacterError', 'NoDataAllowedError', 'NoModificationAllowedError', 'NotFoundError', 'NotSupportedError', 'InUseAttributeError',
  'InvalidStateError', 'SyntaxError', 'InvalidModificationError', 'NamespaceError', 'InvalidAccessError', 'ValidationError', 'TypeMismatchError', 'SecurityError', 'NetworkError', 'AbortError', 'URLMismatchError', 'QuotaExceededError', 'TimeoutError', 'InvalidNodeTypeError', 'DataCloneError'];
const constName = (n) => ({ DOMStringSizeError: 'DOMSTRING_SIZE_ERR', IndexSizeError: 'INDEX_SIZE_ERR', InUseAttributeError: 'INUSE_ATTRIBUTE_ERR', URLMismatchError: 'URL_MISMATCH_ERR' })[n] ??
  `${n.replace(/Error$/, '').replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}_ERR`;
// three names have a constant and no code any more
const codeOf = new Map(names.map((n, i) => [n, i + 1]).filter(([n]) => !['DOMStringSizeError', 'NoDataAllowedError', 'ValidationError'].includes(n)));

const { markTransferMode, kClone, kDeserialize } = require('internal/worker/js_transferable');
// An instance is a real error (Error.isError() says so) with the prototype changed; this adds private fields to it.
class Fields extends class { constructor(o) { return o; } } {
  #data;
  constructor(o, data) { super(o); this.#data = data; }
  static of(o) { if (o === null || typeof o !== 'object' || !(#data in o)) throw new ERR_INVALID_THIS('DOMException'); return o.#data; }
}
const hidden = (value) => ({ __proto__: null, value, writable: true, configurable: true, enumerable: false });
class DOMException {
  constructor(message = '', options = 'Error') {
    let name = 'Error', cause, hasCause = false;
    if (options !== null && typeof options === 'object') {
      name = 'name' in options ? `${options.name}` : 'Error';
      if ('cause' in options) { cause = options.cause; hasCause = true; }
    } else name = `${options}`;
    message = `${message}`;
    const self = new Error();
    Object.setPrototypeOf(self, new.target.prototype);
    new Fields(self, { name, message });
    markTransferMode(self, true, false);
    // The stack's header shows the name given.
    Object.defineProperties(self, { name: hidden(name), message: hidden(message) });
    Error.captureStackTrace(self, new.target);
    delete self.name;
    delete self.message;
    if (hasCause) Object.defineProperty(self, 'cause', hidden(cause));
    return self;
  }
  [kClone]() { return { data: { ...Fields.of(this), stack: this.stack, cause: this.cause, hasCause: Object.hasOwn(this, 'cause') }, deserializeInfo: 'internal/domexception:DOMException' }; }
  [kDeserialize](d) {
    Object.assign(Fields.of(this), { name: d.name, message: d.message });
    this.stack = d.stack;
    if (d.hasCause) Object.defineProperty(this, 'cause', hidden(d.cause));
  }
  get name() { return Fields.of(this).name; }
  get message() { return Fields.of(this).message; }
  get code() { const { name } = Fields.of(this); return name === 'QuotaExceededError' ? 22 : codeOf.get(name) ?? 0; }
}
Object.setPrototypeOf(DOMException.prototype, Error.prototype);
Object.defineProperties(DOMException.prototype, {
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'DOMException' },
  name: { __proto__: null, enumerable: true }, message: { __proto__: null, enumerable: true }, code: { __proto__: null, enumerable: true },
});
for (const [i, n] of names.entries()) {
  const d = { __proto__: null, enumerable: true, value: i + 1 };
  Object.defineProperty(DOMException, constName(n), d);
  Object.defineProperty(DOMException.prototype, constName(n), d);
}
for (const k of [kClone, kDeserialize]) Object.defineProperty(DOMException.prototype, k, { enumerable: false });
module.exports = DOMException;
