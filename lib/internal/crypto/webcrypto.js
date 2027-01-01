'use strict';
// globalThis.crypto and crypto.webcrypto: the interfaces, their arguments, and in which order things are checked.
// What is done with each algorithm is in internal/crypto/webkeys.
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_THIS } } = require('internal/errors');
const { kEnumerableProperty } = require('internal/util');
const { isPromise, isArrayBuffer } = require('util/types');
const { randomUUID: makeUUID, getRandomValues: fillRandom } = require('internal/crypto/random');
const { fromText } = require('internal/crypto/util');
const { CryptoKey, slotsOf } = require('internal/crypto/keys');

const { isView } = ArrayBuffer;
// loaded with the first call: most programs that look at globalThis.crypto only want random numbers
let idl, keys;
function load() { idl ??= require('internal/crypto/webidl'); keys ??= require('internal/crypto/webkeys'); }
const fail = (message, name) => idl.fail(message, name);

const kContexts = ['1st argument', '2nd argument', '3rd argument', '4th argument', '5th argument', '6th argument', '7th argument'];
const convert = (prefix, type, value, i) => idl.converters[type](value, { __proto__: null, prefix, context: kContexts[i] });

/** Runs a method: its arguments are converted to the types given, in order, and the result or error goes into a promise. */
function call(self, method, args, required, types, run) {
  try {
    if (self !== subtle) throw new ERR_INVALID_THIS('SubtleCrypto');
    load();
    const prefix = `Failed to execute '${method}' on 'SubtleCrypto'`, a = [];
    idl.requiredArguments(args.length, required, { prefix });
    for (let i = 0; i < types.length; i++) a[i] = types[i] === undefined ? args[i] : typeof types[i] === 'function' ? types[i](prefix, args[i], i) : convert(prefix, types[i], args[i], i);
    const r = Reflect.apply(run, undefined, a);
    return isPromise(r) ? r : new Promise((resolve) => keys.settle(resolve, r));
  } catch (e) { return new Promise((_, reject) => reject(e)); }
}

// ---- checks shared by the methods

/** That a key is one for this algorithm and may be used so. */
function allow(key, { name }, usage, text) {
  const { algorithm, usages } = slotsOf(key);
  if (algorithm.name !== name) throw fail('Key algorithm mismatch', 'InvalidAccessError');
  if (!usages.includes(usage)) throw fail(text, 'InvalidAccessError');
}
/** The same where usage comes first. */
function allowDerive(key, { name }, usage) {
  const { algorithm, usages } = slotsOf(key);
  if (!usages.includes(usage)) throw fail(`baseKey does not have ${usage} usage`, 'InvalidAccessError');
  if (algorithm.name !== name) throw fail('Key algorithm mismatch', 'InvalidAccessError');
}
function allowKem(key, { name }, usage, which) {
  const { algorithm, usages } = slotsOf(key);
  if (algorithm.name !== name) throw fail('key algorithm mismatch', 'InvalidAccessError');
  if (!usages.includes(usage)) throw fail(`${which} does not have ${usage} usage`, 'InvalidAccessError');
}

/** How many bits a key of an algorithm is derived from; null for as many as there are. */
function keyLength(algorithm) {
  idl.validateAlgorithm(algorithm, 'get key length');
  const { name, length, hash } = algorithm;
  switch (name) {
    case 'HMAC':
      if (length === 0) throw new ERR_INVALID_ARG_VALUE('algorithm.length', length, 'must not be zero');
      return length ?? keys.blockBits(hash.name);
    case 'KMAC128': case 'KMAC256': return length ?? +name.slice(4);
    case 'ChaCha20-Poly1305': return 256;
    default: return name.startsWith('AES-') ? length : null;
  }
}

// ---- JWK that goes through JSON

/** Iterates an array without what scripts can replace. */
function plainValues() {
  let i = 0;
  const next = () => (i < this.length ? { __proto__: null, done: false, value: this[i++] } : { __proto__: null, done: true, value: undefined });
  return { __proto__: null, next };
}
/** Cuts off prototypes, so that neither toJSON() nor inherited members have a say. */
function detach(value) {
  if (value === null || typeof value !== 'object') return;
  Object.setPrototypeOf(value, null);
  if (Array.isArray(value)) Object.defineProperty(value, Symbol.iterator, { __proto__: null, value: plainValues });
  const names = Object.keys(value);
  for (let i = 0; i < names.length; i++) detach(value[names[i]]);
}
function parseJwk(bytes) {
  let key;
  try {
    const parsed = JSON.parse(apply(decode, new TextDecoder('utf-8', { fatal: true }), [bytes]));
    detach(parsed);
    key = idl.converters.JsonWebKey(parsed);
  } catch (cause) { throw new DOMException('Invalid wrapped JWK key', { name: 'DataError', cause }); }
  if (key.kty === undefined) throw fail('Invalid wrapped JWK key', 'DataError');
  return key;
}
function jwkBytes(jwk, name) {
  detach(jwk);
  let json = JSON.stringify(jwk);
  if (name === 'AES-KW' && json.length % 8 !== 0) json += ' '.repeat(8 - json.length % 8);
  return fromText(json);
}

const { TextDecoder } = require('internal/encoding'), DOMException = require('internal/domexception'), { Promise } = globalThis;
const { apply } = Reflect, { decode } = TextDecoder.prototype;

const kAlgorithm = 'AlgorithmIdentifier', kKeyUsages = 'sequence<KeyUsage>';
/** key data is a JWK when it is not bytes */
const bytesOrJwk = (prefix, value, i) => convert(prefix, isView(value) || isArrayBuffer(value) ? 'BufferSource' : 'JsonWebKey', value, i);
const optionalLength = (prefix, value, i) => (value == null ? null : idl.converters['unsigned long'](value, { __proto__: null, prefix, context: kContexts[i], enforceRange: true }));
/** What an algorithm is for one operation, or else for another; wrapping falls back to encrypting. */
function normalizeEither(algorithm, first, second) { try { return idl.normalizeAlgorithm(algorithm, first); } catch { return idl.normalizeAlgorithm(algorithm, second); } }

class SubtleCrypto {
  constructor() { throw new ERR_ILLEGAL_CONSTRUCTOR(); }

  encrypt(algorithm, key, data) { return call(this, 'encrypt', arguments, 3, [kAlgorithm, 'CryptoKey', 'BufferSource'], (a, k, d) => cipher(a, k, d, true)); }
  decrypt(algorithm, key, data) { return call(this, 'decrypt', arguments, 3, [kAlgorithm, 'CryptoKey', 'BufferSource'], (a, k, d) => cipher(a, k, d, false)); }
  sign(algorithm, key, data) { return call(this, 'sign', arguments, 3, [kAlgorithm, 'CryptoKey', 'BufferSource'], (a, k, d) => signOrVerify(a, k, d)); }
  verify(algorithm, key, signature, data) { return call(this, 'verify', arguments, 4, [kAlgorithm, 'CryptoKey', 'BufferSource', 'BufferSource'], (a, k, s, d) => signOrVerify(a, k, d, s)); }
  digest(algorithm, data) { return call(this, 'digest', arguments, 2, [kAlgorithm, 'BufferSource'], (a, d) => keys.hash(idl.normalizeAlgorithm(a, 'digest'), d)); }
  generateKey(algorithm, extractable, keyUsages) {
    return call(this, 'generateKey', arguments, 3, [kAlgorithm, 'boolean', kKeyUsages], (a, e, u) => keys.generateKey(idl.normalizeAlgorithm(a, 'generateKey'), e, u));
  }
  deriveKey(algorithm, baseKey, derivedKeyType, extractable, keyUsages) {
    return call(this, 'deriveKey', arguments, 5, [kAlgorithm, 'CryptoKey', kAlgorithm, 'boolean', kKeyUsages], (a, base, wanted, e, u) => {
      a = idl.normalizeAlgorithm(a, 'deriveBits');
      const type = idl.normalizeAlgorithm(wanted, 'importKey'), sized = idl.normalizeAlgorithm(wanted, 'get key length');
      allowDerive(base, a, 'deriveKey');
      const { 0: compute, 1: then } = keys.derive(a, base, keyLength(sized));
      return keys.job(a.name === 'PBKDF2' ? 'PBKDF2REQUEST' : 'DERIVEBITSREQUEST', compute, (secret) => keys.importKey('raw-secret', then ? then(secret) : secret, type, e, u));
    });
  }
  deriveBits(algorithm, baseKey, length = null) {
    return call(this, 'deriveBits', arguments, 2, [kAlgorithm, 'CryptoKey', optionalLength], (a, base, n) => {
      a = idl.normalizeAlgorithm(a, 'deriveBits');
      allowDerive(base, a, 'deriveBits');
      const { 0: compute, 1: then } = keys.derive(a, base, n);
      return keys.job(a.name === 'PBKDF2' ? 'PBKDF2REQUEST' : 'DERIVEBITSREQUEST', compute, then);
    });
  }
  importKey(format, keyData, algorithm, extractable, keyUsages) {
    const { 1: given } = arguments;
    return call(this, 'importKey', arguments, 5, ['KeyFormat', bytesOrJwk, kAlgorithm, 'boolean', kKeyUsages], (f, data, a, e, u) => {
      a = idl.normalizeAlgorithm(a, 'importKey');
      if ((f === 'jwk') === (isView(given) || isArrayBuffer(given))) throw new ERR_INVALID_ARG_TYPE('keyData', f === 'jwk' ? 'JsonWebKey' : 'BufferSource', data);
      return keys.importKey(f, data, a, e, u);
    });
  }
  exportKey(format, key) { return call(this, 'exportKey', arguments, 2, ['KeyFormat', 'CryptoKey'], (f, k) => keys.exportKey(f, k)); }
  wrapKey(format, key, wrappingKey, wrapAlgorithm) {
    return call(this, 'wrapKey', arguments, 4, ['KeyFormat', 'CryptoKey', 'CryptoKey', kAlgorithm], (f, key, wrapping, a) => {
      a = normalizeEither(a, 'wrapKey', 'encrypt');
      allow(wrapping, a, 'wrapKey', 'Unable to use this key to wrapKey');
      const out = keys.exportKey(f, key);
      return keys.job('CIPHERREQUEST', keys.crypt(true, a, wrapping, f === 'jwk' ? jwkBytes(out, a.name) : out));
    });
  }
  unwrapKey(format, wrappedKey, unwrappingKey, unwrapAlgorithm, unwrappedKeyAlgorithm, extractable, keyUsages) {
    return call(this, 'unwrapKey', arguments, 7, ['KeyFormat', 'BufferSource', 'CryptoKey', kAlgorithm, kAlgorithm, 'boolean', kKeyUsages], (f, wrapped, unwrapping, a, type, e, u) => {
      a = normalizeEither(a, 'unwrapKey', 'decrypt');
      type = idl.normalizeAlgorithm(type, 'importKey');
      allow(unwrapping, a, 'unwrapKey', 'Unable to use this key to unwrapKey');
      return keys.job('CIPHERREQUEST', keys.crypt(false, a, unwrapping, wrapped), (bytes) => keys.importKey(f, f === 'jwk' ? parseJwk(bytes) : bytes, type, e, u));
    });
  }
  getPublicKey(key, keyUsages) {
    return call(this, 'getPublicKey', arguments, 2, ['CryptoKey', kKeyUsages], (key, u) => {
      const { type } = slotsOf(key).data;
      if (type !== 'private') throw fail('key must be a private key', type === 'secret' ? 'NotSupportedError' : 'InvalidAccessError');
      return keys.publicKeyOf(key, u);
    });
  }
  encapsulateBits(encapsulationAlgorithm, encapsulationKey) {
    return call(this, 'encapsulateBits', arguments, 2, [kAlgorithm, 'CryptoKey'], (a, key) => {
      allowKem(key, idl.normalizeAlgorithm(a, 'encapsulate'), 'encapsulateBits', 'encapsulationKey');
      return keys.job('DERIVEBITSREQUEST', keys.encapsulate(key));
    });
  }
  encapsulateKey(encapsulationAlgorithm, encapsulationKey, sharedKeyAlgorithm, extractable, keyUsages) {
    return call(this, 'encapsulateKey', arguments, 5, [kAlgorithm, 'CryptoKey', kAlgorithm, 'boolean', kKeyUsages], (a, key, type, e, u) => {
      a = idl.normalizeAlgorithm(a, 'encapsulate');
      type = idl.normalizeAlgorithm(type, 'importKey');
      allowKem(key, a, 'encapsulateKey', 'encapsulationKey');
      return keys.job('DERIVEBITSREQUEST', keys.encapsulate(key), ({ sharedKey, ciphertext }) => ({ ciphertext, sharedKey: keys.importKey('raw-secret', sharedKey, type, e, u) }));
    });
  }
  decapsulateBits(decapsulationAlgorithm, decapsulationKey, ciphertext) {
    return call(this, 'decapsulateBits', arguments, 3, [kAlgorithm, 'CryptoKey', 'BufferSource'], (a, key, c) => {
      allowKem(key, idl.normalizeAlgorithm(a, 'decapsulate'), 'decapsulateBits', 'decapsulationKey');
      return keys.job('DERIVEBITSREQUEST', keys.decapsulate(key, c));
    });
  }
  decapsulateKey(decapsulationAlgorithm, decapsulationKey, ciphertext, sharedKeyAlgorithm, extractable, keyUsages) {
    return call(this, 'decapsulateKey', arguments, 6, [kAlgorithm, 'CryptoKey', 'BufferSource', kAlgorithm, 'boolean', kKeyUsages], (a, key, c, type, e, u) => {
      a = idl.normalizeAlgorithm(a, 'decapsulate');
      type = idl.normalizeAlgorithm(type, 'importKey');
      allowKem(key, a, 'decapsulateKey', 'decapsulationKey');
      return keys.job('DERIVEBITSREQUEST', keys.decapsulate(key, c), (secret) => keys.importKey('raw-secret', secret, type, e, u));
    });
  }

  static supports(operation, algorithm, lengthOrAdditionalAlgorithm = null) {
    load();
    const prefix = "Failed to execute 'supports' on 'SubtleCrypto'", extra = lengthOrAdditionalAlgorithm;
    idl.requiredArguments(arguments.length, 2, { prefix });
    operation = convert(prefix, 'DOMString', operation, 0);
    algorithm = convert(prefix, kAlgorithm, algorithm, 1);
    const length = extra === null ? null : typeof extra === 'number' ? optionalLength(prefix, extra, 2) : undefined;
    const other = length === undefined ? convert(prefix, kAlgorithm, extra, 2) : undefined;
    if (!kOperations.includes(operation)) return false;
    try { return supports(operation, algorithm, length ?? null, other); } catch { return false; }
  }
}
const kOperations = ['decapsulateBits', 'decapsulateKey', 'decrypt', 'deriveBits', 'deriveKey', 'digest', 'encapsulateBits', 'encapsulateKey', 'encrypt', 'exportKey', 'generateKey', 'getPublicKey', 'importKey', 'sign', 'unwrapKey', 'verify', 'wrapKey'];

function cipher(algorithm, key, data, encrypting) {
  const op = encrypting ? 'encrypt' : 'decrypt';
  algorithm = idl.normalizeAlgorithm(algorithm, op);
  allow(key, algorithm, op, `Unable to use this key to ${op}`);
  return keys.job('CIPHERREQUEST', keys.crypt(encrypting, algorithm, key, data));
}
function signOrVerify(algorithm, key, data, signature = undefined) {
  const op = signature === undefined ? 'sign' : 'verify';
  algorithm = idl.normalizeAlgorithm(algorithm, op);
  allow(key, algorithm, op, `Unable to use this key to ${op}`);
  return keys.signVerify(key, data, algorithm, signature);
}

// ---- SubtleCrypto.supports()

/** Whether a secret of so many bits can become a key for an algorithm. */
function takesSecret({ name, length }, bits) {
  if (name.startsWith('AES-')) return bits === 128 || bits === 192 || bits === 256;
  if (name === 'ChaCha20-Poly1305') return bits === 256;
  if (name === 'HMAC' || name.startsWith('KMAC')) return length === undefined || Math.ceil(length / 8) * 8 === bits;
  return name === 'HKDF' || name === 'PBKDF2' || name.startsWith('Argon2');
}
function supports(op, algorithm, length, other) {
  if (op === 'getPublicKey') return /^(ML|RS|EC|Ed|X)/.test(idl.normalizeAlgorithm(algorithm, 'exportKey').name);
  if (other !== undefined) {
    switch (op) {
      case 'deriveKey':
        if (!check('importKey', other)) return false;
        length = keyLength(idl.normalizeAlgorithm(other, 'get key length'));
        op = 'deriveBits';
        break;
      case 'wrapKey': if (!check('exportKey', other)) return false; break;
      case 'unwrapKey': if (!check('importKey', other)) return false; break;
      case 'encapsulateKey': case 'decapsulateKey': {
        idl.normalizeAlgorithm(algorithm, 'get shared key length');
        const type = idl.normalizeAlgorithm(other, 'importKey');
        idl.validateAlgorithm(type, 'importKey');
        // every KEM there is gives 32 bytes
        if (!takesSecret(type, 256)) return false;
      }
    }
  }
  return check(op, algorithm, length);
}
const kMostBits = { '__proto__': null, 'X25519': 256, 'X448': 448, 'P-256': 256, 'P-384': 384, 'P-521': 528 };
function check(op, algorithm, length = null) {
  if (op.startsWith('encapsulate')) op = 'encapsulate'; else if (op.startsWith('decapsulate')) op = 'decapsulate';
  let normal;
  try { normal = idl.normalizeAlgorithm(algorithm, op); idl.validateAlgorithm(normal, op); } catch { return op === 'wrapKey' ? check('encrypt', algorithm) : op === 'unwrapKey' ? check('decrypt', algorithm) : false; }
  const { name } = normal;
  if (op === 'deriveBits') {
    keys.validateDerivation(normal, length);
    return !(length > kMostBits[name === 'ECDH' ? slotsOf(normal.public).algorithm.namedCurve : name]);
  }
  if (op === 'generateKey' && name === 'HMAC' && normal.length === undefined) keys.blockBits(normal.hash.name);
  return true;
}

// ---- Crypto

let webidl;
const kRandomOptions = { __proto__: null, prefix: "Failed to execute 'getRandomValues' on 'Crypto'", context: kContexts[0] };
class Crypto {
  constructor() { throw new ERR_ILLEGAL_CONSTRUCTOR(); }
  get subtle() { if (this !== crypto) throw new ERR_INVALID_THIS('Crypto'); return subtle; }
  getRandomValues(array) {
    if (this !== crypto) throw new ERR_INVALID_THIS('Crypto');
    webidl ??= require('internal/webidl');
    webidl.requiredArguments(arguments.length, 1, kRandomOptions);
    return fillRandom(webidl.converters.ArrayBufferView(array, kRandomOptions));
  }
  randomUUID() { if (this !== crypto) throw new ERR_INVALID_THIS('Crypto'); return makeUUID(); }
}
const subtle = Object.create(SubtleCrypto.prototype), crypto = Object.create(Crypto.prototype);
for (const C of [Crypto, SubtleCrypto]) {
  Object.defineProperty(C.prototype, Symbol.toStringTag, { __proto__: null, configurable: true, value: C.name });
  for (const n of Object.getOwnPropertyNames(C.prototype)) if (n !== 'constructor') Object.defineProperty(C.prototype, n, kEnumerableProperty);
}
Object.defineProperty(SubtleCrypto, 'supports', kEnumerableProperty);

/** KeyObject.prototype.toCryptoKey, whose this has been checked. */
function keyObjectToCryptoKey(data, algorithm, extractable, keyUsages) {
  load();
  const { converters } = idl;
  algorithm = idl.normalizeAlgorithm(converters.AlgorithmIdentifier(algorithm), 'importKey');
  return keys.fromKeyData(data, algorithm, converters.boolean(extractable), converters[kKeyUsages](keyUsages));
}

module.exports = { Crypto, CryptoKey, SubtleCrypto, crypto, keyObjectToCryptoKey };
