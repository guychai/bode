'use strict';
// globalThis.crypto and crypto.webcrypto.
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_THIS, ERR_MISSING_ARGS } } = require('internal/errors');
const { getRandomValues: fillRandom, randomUUID: makeUUID } = require('internal/crypto/random');

class SubtleCrypto { constructor() { throw new ERR_ILLEGAL_CONSTRUCTOR(); } }
class Crypto {
  constructor() { throw new ERR_ILLEGAL_CONSTRUCTOR(); }
  get subtle() { if (this !== crypto) throw new ERR_INVALID_THIS('Crypto'); return subtle; }
  getRandomValues(array) {
    if (this !== crypto) throw new ERR_INVALID_THIS('Crypto');
    if (arguments.length < 1) throw new ERR_MISSING_ARGS("Failed to execute 'getRandomValues' on 'Crypto': 1 argument required, but only 0 present.");
    return fillRandom(array);
  }
  randomUUID() { if (this !== crypto) throw new ERR_INVALID_THIS('Crypto'); return makeUUID(); }
}
const subtle = Object.create(SubtleCrypto.prototype), crypto = Object.create(Crypto.prototype);
for (const C of [Crypto, SubtleCrypto]) {
  Object.defineProperty(C.prototype, Symbol.toStringTag, { __proto__: null, configurable: true, value: C.name });
  for (const n of Object.getOwnPropertyNames(C.prototype)) if (n !== 'constructor') Object.defineProperty(C.prototype, n, { __proto__: null, enumerable: true });
}
module.exports = { Crypto, SubtleCrypto, crypto };
