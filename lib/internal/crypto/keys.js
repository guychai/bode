'use strict';
const { kHostObject } = require('internal/options');
// KeyObject and CryptoKey: handles on the records of internal/crypto/keydata, and what counts as a key in arguments.
const { codes: { ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS, ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE, ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_THIS, ERR_MISSING_PASSPHRASE } } = require('internal/errors');
const { validateObject, validateOneOf, validateString } = require('internal/validators');
const { customInspectSymbol, kEnumerableProperty } = require('internal/util');
const { markTransferMode, kClone, kDeserialize } = require('internal/worker/js_transferable');
const { getArrayBufferOrView, isBytes, bytesOf, FastBuffer, cryptoError, osslError, osslText } = require('internal/crypto/util');
const { KeyData, secretKey, readKey } = require('internal/crypto/keydata');
const { isAnyArrayBuffer } = require('util/types');
const { isView } = ArrayBuffer;

const warned = new Set();
function warnOnce(code, message) { if (!warned.has(code)) { warned.add(code); process.emitWarning(message, 'DeprecationWarning', code); } }
const emitDEP0203 = () => warnOnce('DEP0203', 'Passing a CryptoKey to node:crypto functions is deprecated.');

// ---- KeyObject

let dataOf, isKeyObject;
class KeyObject {
  #data;
  constructor(type, handle) {
    if (type !== 'secret' && type !== 'public' && type !== 'private') throw new ERR_INVALID_ARG_VALUE('type', type);
    if (!(handle instanceof KeyData)) throw new ERR_INVALID_ARG_TYPE('handle', 'object', handle);
    this.#data = handle;
    markTransferMode(this, true, false);
  }
  get type() { return dataOf(this).type; }
  toCryptoKey(algorithm, extractable, keyUsages) { return require('internal/crypto/webcrypto').keyObjectToCryptoKey(dataOf(this), algorithm, extractable, keyUsages); }
  static from(key) {
    if (!isCryptoKey(key)) throw new ERR_INVALID_ARG_TYPE('key', 'CryptoKey', key);
    if (!slotsOf(key).extractable) warnOnce('DEP0204', 'Passing a non-extractable CryptoKey to KeyObject.from() is deprecated.');
    if (slotsOf(key).second !== undefined) throw new ERR_INVALID_ARG_VALUE('key', key, 'cannot be represented by a single KeyObject');
    return keyObject(slotsOf(key).data);
  }
  equals(otherKeyObject) {
    if (!isKeyObject(otherKeyObject)) throw new ERR_INVALID_ARG_TYPE('otherKeyObject', 'KeyObject', otherKeyObject);
    return dataOf(this).equals(dataOf(otherKeyObject));
  }
  [kClone]() { const data = { ...dataOf(this) }; return { data, deserializeInfo: `internal/crypto/keys:Cloned_${data.type}` }; }
  [kDeserialize](plain) { restore(this.#data, plain); }
  static {
    isKeyObject = (key) => key !== null && typeof key === 'object' && #data in key;
    dataOf = (key) => { if (key === null || typeof key !== 'object' || !(#data in key)) throw new ERR_INVALID_THIS('KeyObject'); return key.#data; };
  }
}
/** Puts into an empty record what came from another thread; byte strings arrive as plain Uint8Arrays. */
function restore(data, plain) {
  for (const [k, v] of Object.entries(plain)) data[k] = isView(v) ? new FastBuffer(v.buffer, v.byteOffset, v.byteLength) : Array.isArray(v) ? v.map((x) => { const r = {}; restore(r, x); return r; }) : v;
}
Object.defineProperty(KeyObject.prototype, kHostObject, { __proto__: null, value: true });
Object.defineProperty(KeyObject.prototype, Symbol.toStringTag, { __proto__: null, configurable: true, value: 'KeyObject' });

class SecretKeyObject extends KeyObject {
  constructor(handle) { super('secret', handle); }
  get symmetricKeySize() { const d = dataOf(this); if (d.type !== 'secret') throw new ERR_INVALID_THIS('SecretKeyObject'); return d.data.length; }
  export(options) {
    const d = dataOf(this);
    if (options !== undefined) {
      validateObject(options, 'options');
      validateOneOf(options.format, 'options.format', [undefined, 'buffer', 'jwk']);
      if (options.format === 'jwk') return { ...d.jwk() };
    }
    return Buffer.from(d.data);
  }
}
/** Node has no name for keys of SM2. */
const kindName = ({ kind }) => (kind === 'sm2' ? undefined : kind);
function asymmetric(key) { const d = dataOf(key); if (d.type === 'secret') throw new ERR_INVALID_THIS('AsymmetricKeyObject'); return d; }
class AsymmetricKeyObject extends KeyObject {
  get asymmetricKeyType() { return kindName(asymmetric(this)); }
  get asymmetricKeyDetails() { return asymmetric(this).details; }
}
class PublicKeyObject extends AsymmetricKeyObject {
  constructor(handle) { super('public', handle); }
  export(options) {
    const d = dataOf(this);
    switch (options?.format) {
      case 'jwk': return { ...d.jwk() };
      case 'raw-public': {
        if (d.kind !== 'ec') return d.rawPublic();
        const { type = 'uncompressed' } = options;
        validateOneOf(type, 'options.type', ['compressed', 'uncompressed']);
        return d.rawPublic(type === 'compressed');
      }
      default: return writeKey(d, parsePublicKeyEncoding(options, kindName(d)));
    }
  }
}
class PrivateKeyObject extends AsymmetricKeyObject {
  constructor(handle) { super('private', handle); }
  export(options) {
    const d = dataOf(this);
    if (options?.passphrase !== undefined && options.format !== 'pem' && options.format !== 'der') throw new ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS(options.format, 'does not support encryption');
    switch (options?.format) {
      case 'jwk': return { ...d.jwk() };
      case 'raw-private': return d.rawPrivate();
      case 'raw-seed': return d.rawSeed();
      default: return writeKey(d, parsePrivateKeyEncoding(options, kindName(d)));
    }
  }
}
const kClasses = { __proto__: null, secret: SecretKeyObject, public: PublicKeyObject, private: PrivateKeyObject };
const keyObject = (data) => new kClasses[data.type](data);
/** Makes the receiving end of a key that is on its way; its record is filled in afterwards. */
function shell(type) {
  const f = function() { return keyObject(new KeyData(type)); };
  f.prototype = kClasses[type].prototype;
  return f;
}

/** A key in the encoding asked for: { format, type, cipher, passphrase }; without a format, a KeyObject. */
function writeKey(data, { format, type, cipher, passphrase }) {
  switch (format) {
    case undefined: return keyObject(data);
    case 'jwk': return { ...data.jwk() };
    case 'raw-public': return data.rawPublic(type === 'compressed');
    case 'raw-private': return data.rawPrivate();
    case 'raw-seed': return data.rawSeed();
    default: return data.export(format, type, cipher, passphrase);
  }
}

// ---- encodings asked for or announced in options

const option = (name, prefix) => `${prefix ?? 'options'}.${name}`;
const isStringOrBuffer = (v) => typeof v === 'string' || isBytes(v);
const encodeKeyString = (value, encoding) => Buffer.from(value, encoding === 'buffer' ? 'utf8' : encoding);

function parseKeyType(type, required, keyType, isPublic, objName) {
  if (type === undefined && !required) return undefined;
  if (type === 'pkcs1') {
    if (keyType !== undefined && keyType !== 'rsa') throw new ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS(type, 'can only be used for RSA keys');
    return type;
  }
  if ((type === 'spki' && isPublic !== false) || (type === 'pkcs8' && isPublic !== true)) return type;
  if (type === 'sec1' && isPublic !== true) {
    if (keyType !== undefined && keyType !== 'ec') throw new ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS(type, 'can only be used for EC keys');
    return type;
  }
  throw new ERR_INVALID_ARG_VALUE(option('type', objName), type);
}
/** Checks { format, type, cipher, passphrase }. Without a keyType they describe input. isPublic is undefined for "either". */
function parseKeyEncoding(enc, keyType, isPublic, objName) {
  validateObject(enc, 'options');
  const isInput = keyType === undefined;
  const { format: given, type: typeStr } = enc;
  let format = given, type;
  if (format === undefined && isInput) format = 'pem';
  if (!['pem', 'der', 'jwk', 'raw-public', 'raw-private', 'raw-seed'].includes(format)) throw new ERR_INVALID_ARG_VALUE(option('format', objName), format);
  if (format === 'raw-public') {
    if (isPublic === false) throw new ERR_INVALID_ARG_VALUE(option('format', objName), format);
    if (typeStr !== undefined && typeStr !== 'uncompressed' && typeStr !== 'compressed') throw new ERR_INVALID_ARG_VALUE(option('type', objName), typeStr);
    type = typeStr ?? 'uncompressed';
  } else if (format.startsWith('raw-')) {
    if (isPublic === true) throw new ERR_INVALID_ARG_VALUE(option('format', objName), format);
    if (typeStr !== undefined) throw new ERR_INVALID_ARG_VALUE(option('type', objName), typeStr);
  } else type = parseKeyType(typeStr, (!isInput || format === 'der') && format !== 'jwk', keyType, isPublic, objName);
  let cipher, passphrase, encoding;
  if (isPublic !== true) {
    ({ cipher, passphrase, encoding } = enc);
    if (format === 'raw-private' || format === 'raw-seed') {
      if (cipher != null || passphrase !== undefined) throw new ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS('raw format', 'does not support encryption');
      return { format, type };
    }
    if (!isInput) {
      if (cipher != null) {
        if (typeof cipher !== 'string') throw new ERR_INVALID_ARG_VALUE(option('cipher', objName), cipher);
        if (format === 'der' && (type === 'pkcs1' || type === 'sec1')) throw new ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS(type, 'does not support encryption');
      } else if (passphrase !== undefined) throw new ERR_INVALID_ARG_VALUE(option('cipher', objName), cipher, 'is required when a passphrase is specified');
    }
    if ((isInput && passphrase !== undefined && !isStringOrBuffer(passphrase)) || (!isInput && cipher != null && !isStringOrBuffer(passphrase))) throw new ERR_INVALID_ARG_VALUE(option('passphrase', objName), passphrase);
  }
  if (typeof passphrase === 'string') passphrase = encodeKeyString(passphrase, encoding);
  return { format, type, cipher, passphrase };
}
const parsePublicKeyEncoding = (enc, keyType, objName) => parseKeyEncoding(enc, keyType, keyType ? true : undefined, objName);
const parsePrivateKeyEncoding = (enc, keyType, objName) => parseKeyEncoding(enc, keyType, false, objName);

// ---- keys as arguments

const kConsumePublic = 0, kConsumePrivate = 1, kCreatePublic = 2, kCreatePrivate = 3;
const kBytes = ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'];
const keyTypes = (keyObjects, url = false) => [...kBytes, 'string', ...(keyObjects ? ['KeyObject', 'CryptoKey'] : []), ...(url ? ['URL'] : [])];
const isURL = (v) => typeof v === 'object' && v !== null && require('internal/url').isURLInstance(v);

/** The record behind a KeyObject or CryptoKey, if it is a key of the right type for the purpose; undefined for other values. */
function heldKey(key, ctx) {
  let data;
  if (isKeyObject(key)) data = dataOf(key);
  else if (isCryptoKey(key)) { emitDEP0203(); ({ data } = slotsOf(key)); } else return undefined;
  if (ctx === kCreatePrivate) throw new ERR_INVALID_ARG_TYPE('key', keyTypes(false, true), key);
  if (data.type !== 'private') {
    if (ctx === kConsumePrivate || ctx === kCreatePublic) throw new ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE(data.type, 'private');
    if (data.type !== 'public') throw new ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE(data.type, 'private or public');
  }
  return { data };
}
/** Keys named by a URL come from OpenSSL's STORE; here only files can be read. */
function storeKey(url, name, passphrase, encoding, properties) {
  // what the URL really is, whatever its accessors were replaced with
  let uri = require('internal/url').hrefOf(url);
  if (uri.startsWith('file:')) uri = require('internal/url').fileURLToPath(uri);
  if (uri.includes('\0')) throw new ERR_INVALID_ARG_VALUE(name, url, 'must be a URL without null bytes');
  if (passphrase !== undefined) {
    if (!isStringOrBuffer(passphrase)) throw new ERR_INVALID_ARG_VALUE(option('passphrase', name), passphrase);
    if (typeof passphrase === 'string') passphrase = encodeKeyString(passphrase, encoding);
  }
  if (properties !== undefined) {
    validateString(properties, option('properties', name));
    if (properties.includes('\0')) throw new ERR_INVALID_ARG_VALUE(option('properties', name), properties, 'must be a string without null bytes');
  }
  return { format: 'store', data: uri, passphrase };
}
/** What readKey() takes, from any key argument. */
function prepareAsymmetricKey(key, ctx, name = 'key') {
  if (typeof key === 'string') return { format: 'pem', data: encodeKeyString(key) };
  if (isView(key)) return { format: 'pem', data: key };
  const wantsPrivate = ctx === kConsumePrivate || ctx === kCreatePrivate;
  const held = heldKey(key, ctx);
  if (held) return held;
  if (wantsPrivate && isURL(key)) return storeKey(key, name);
  if (isAnyArrayBuffer(key)) return { format: 'pem', data: key };
  if (typeof key !== 'object') throw new ERR_INVALID_ARG_TYPE(name, keyTypes(ctx !== kCreatePrivate, wantsPrivate), key);
  const { key: data, encoding, format, properties } = key;
  let isData = typeof data === 'string' || isView(data);
  if (!isData) { const inner = heldKey(data, ctx); if (inner) return inner; }
  isData ||= isAnyArrayBuffer(data);
  if (!isData && wantsPrivate && isURL(data)) return storeKey(data, name, key.passphrase, encoding, properties);
  if (format === 'jwk') { validateObject(data, `${name}.key`); return { data, format }; }
  if (format === 'raw-public' || format === 'raw-private' || format === 'raw-seed') {
    if (wantsPrivate && format === 'raw-public') throw new ERR_INVALID_ARG_VALUE(`${name}.format`, format);
    if (!isData || typeof data === 'string') throw new ERR_INVALID_ARG_TYPE(`${name}.key`, kBytes, data);
    validateString(key.asymmetricKeyType, `${name}.asymmetricKeyType`);
    if (key.asymmetricKeyType === 'ec') validateString(key.namedCurve, `${name}.namedCurve`);
    return { data, format, type: key.asymmetricKeyType, namedCurve: key.namedCurve };
  }
  if (!isData) throw new ERR_INVALID_ARG_TYPE(`${name}.key`, keyTypes(ctx !== kCreatePrivate, wantsPrivate), data);
  const bytes = typeof data === 'string' ? encodeKeyString(data, encoding) : data;
  return { ...parseKeyEncoding(key, undefined, wantsPrivate ? false : undefined, name), data: bytes };
}
/** A file's bytes, or an errno (negative). The permission is openssl.store, checked by the caller: not fs.read. */
function readStore(path) {
  const O_CLOEXEC = 0o2000000, fd = sys.open(path, O_CLOEXEC, 0);
  if (fd < 0) return fd;
  try {
    const parts = [];
    for (;;) {
      const part = Buffer.allocUnsafeSlow(65536), n = sys.read(fd, part, 0, part.length, -1);
      if (n < 0) return n;
      if (n === 0) return Buffer.concat(parts);
      parts.push(part.subarray(0, n));
    }
  } finally { sys.close(fd); }
}

function load(input, wantsPrivate) {
  if (input.format === 'store') {
    // the resource is left out: the URL may hold a PIN
    require('internal/process/permission').check('openssl.store');
    const unsupported = () => osslError('OSSL_STORE', 0x8010C, 'unsupported', [osslText('OSSL_STORE', 0x8010C, 'unsupported')]);
    // Anything without an authority may be the name of a file, as OpenSSL has it: only then is the scheme looked at.
    const isPath = input.data[0] === '/', data = /^[^/]*:\/\//.test(input.data) ? -1 : readStore(input.data);
    if (typeof data === 'number') {
      if (!isPath) throw unsupported();
      const text = require('util').getSystemErrorMessage(data), message = `error:${(0x80000000 - data).toString(16)}:system library::${text[0].toUpperCase()}${text.slice(1)}`;
      throw Object.assign(new Error(message), { opensslErrorStack: [message], library: 'system library' });
    }
    // a file may hold either form
    const { passphrase } = input;
    try { return readKey({ format: data.includes('-----BEGIN ') ? 'pem' : 'der', data, passphrase }, wantsPrivate); } catch (e) {
      if (passphrase == null && e.code === 'ERR_OSSL_CRYPTO_INTERRUPTED_OR_CANCELLED') throw new ERR_MISSING_PASSPHRASE('Passphrase required for encrypted key');
      // told apart: no key at all, and something that is not a private key
      if (e.library === 'DECODER routines') throw unsupported();
      if (e.code === undefined || e.library === 'asn1 encoding routines') throw cryptoError('OPERATION_FAILED', 'Failed to load private key through an OpenSSL STORE loader');
      throw e;
    }
  }
  return readKey(input, wantsPrivate);
}
/** The record of a private key argument, or of one that may be public or private. */
const privateKeyData = (key, name) => load(prepareAsymmetricKey(key, kConsumePrivate, name), true);
/** Checks such an argument, and gives the function that reads it. */
function privateKeyInput(key) { const input = prepareAsymmetricKey(key, kConsumePrivate); return () => load(input, true); }
const publicKeyData = (key, name) => load(prepareAsymmetricKey(key, kConsumePublic, name), undefined);
/** The same in two steps, where something else is checked between them. */
const preparedKey = (key, isPublic) => { const input = isPublic ? prepareAsymmetricKey(key, kConsumePublic) : prepareAsymmetricKey(key, kConsumePrivate, 'privateKey'); return () => load(input, isPublic ? undefined : true); };

/** The bytes of a secret key argument. */
function prepareSecretKey(key, encoding, bufferOnly = false) {
  if (!bufferOnly) {
    let data;
    if (isKeyObject(key)) data = dataOf(key);
    else if (isCryptoKey(key)) { emitDEP0203(); ({ data } = slotsOf(key)); }
    if (data !== undefined) { if (data.type !== 'secret') throw new ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE(data.type, 'secret'); return data.data; }
  }
  if (typeof key !== 'string' && !isBytes(key)) throw new ERR_INVALID_ARG_TYPE('key', bufferOnly ? kBytes : keyTypes(true), key);
  return getArrayBufferOrView(key, 'key', encoding);
}
const secretBytes = (key) => prepareSecretKey(key);
function createSecretKey(key, encoding) { return new SecretKeyObject(secretKey(bytesOf(prepareSecretKey(key, encoding, true)))); }
function createPublicKey(key) { return new PublicKeyObject(load(prepareAsymmetricKey(key, kCreatePublic), undefined).public); }
function createPrivateKey(key) { return new PrivateKeyObject(load(prepareAsymmetricKey(key, kCreatePrivate), true)); }

// ---- CryptoKey

const kUsages = ['encrypt', 'decrypt', 'sign', 'verify', 'deriveKey', 'deriveBits', 'wrapKey', 'unwrapKey', 'encapsulateKey', 'encapsulateBits', 'decapsulateKey', 'decapsulateBits'];
let slotsOf, isCryptoKey, makeCryptoKey;
function copyAlgorithm(raw) {
  // scripts may have put anything on Object.prototype
  const r = { ...raw }, has = (k) => Object.hasOwn(r, k);
  if (has('hash')) r.hash = { ...r.hash };
  if (has('publicExponent')) r.publicExponent = new Uint8Array(r.publicExponent);
  return r;
}
let making = false;
class CryptoKey {
  #slots;
  constructor() {
    if (!making) throw new ERR_ILLEGAL_CONSTRUCTOR();
    this.#slots = {};
    markTransferMode(this, true, false);
  }
  [customInspectSymbol](depth, options, inspect = require('internal/inspect').inspect) {
    const s = slotsOf(this);
    if (depth < 0) return this;
    return `CryptoKey ${inspect({ type: s.data.type, extractable: s.extractable, algorithm: copyAlgorithm(s.algorithm), usages: [...s.usages] }, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
  }
  get type() { return slotsOf(this).data.type; }
  get extractable() { return slotsOf(this).extractable; }
  // the same object every time, and nothing the rest of the module looks at
  get algorithm() { const s = slotsOf(this); return s.shownAlgorithm ??= copyAlgorithm(s.algorithm); }
  get usages() { const s = slotsOf(this); return s.shownUsages ??= [...s.usages]; }
  [kClone]() {
    const { data, extractable, algorithm, usages, second } = slotsOf(this);
    return { data: { data: { ...data }, extractable, algorithm, usages, second: second && { ...second } }, deserializeInfo: 'internal/crypto/keys:ClonedCryptoKey' };
  }
  [kDeserialize](plain) {
    const slots = slotsOf(this), { data, second, ...rest } = plain;
    Object.assign(slots, rest, { data: new KeyData(data.type) });
    restore(slots.data, data);
    if (second) { slots.second = new KeyData(second.type); restore(slots.second, second); }
  }
  static {
    isCryptoKey = (key) => key !== null && typeof key === 'object' && #slots in key;
    slotsOf = (key) => { if (!isCryptoKey(key)) throw new ERR_INVALID_THIS('CryptoKey'); return key.#slots; };
    makeCryptoKey = (data, algorithm, usages, extractable, second = undefined) => {
      making = true;
      let key;
      try { key = new CryptoKey(); } finally { making = false; }
      if (data !== undefined) Object.assign(key.#slots, { data, algorithm: copyAlgorithm(algorithm), usages: kUsages.filter((u) => usages.includes(u)), extractable, second });
      return key;
    };
  }
}
Object.defineProperties(CryptoKey.prototype, {
  type: kEnumerableProperty, extractable: kEnumerableProperty, algorithm: kEnumerableProperty, usages: kEnumerableProperty,
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'CryptoKey' },
  [kHostObject]: { __proto__: null, value: true },
});
for (const C of [KeyObject, CryptoKey]) for (const s of [kClone, kDeserialize]) Object.defineProperty(C.prototype, s, { __proto__: null, enumerable: false });
function ClonedCryptoKey() { return makeCryptoKey(); }
ClonedCryptoKey.prototype = CryptoKey.prototype;

/** For deep comparison: false when either is a key and the other is not the same one. */
function equalKeys(a, b, equal) {
  if (isKeyObject(a) || isKeyObject(b)) return isKeyObject(a) && isKeyObject(b) && dataOf(a).equals(dataOf(b));
  if (!isCryptoKey(a) && !isCryptoKey(b)) return true;
  if (!isCryptoKey(a) || !isCryptoKey(b)) return false;
  const x = slotsOf(a), y = slotsOf(b);
  return x.data.equals(y.data) && x.extractable === y.extractable && (x.second === undefined ? y.second === undefined : y.second !== undefined && x.second.equals(y.second)) && equal(x.algorithm, y.algorithm) && equal(x.usages, y.usages);
}

module.exports = {
  KeyObject, SecretKeyObject, PublicKeyObject, PrivateKeyObject, keyObject, isKeyObject, keyDataOf: dataOf, kindName, writeKey, parseKeyEncoding, parsePublicKeyEncoding, parsePrivateKeyEncoding,
  privateKeyData, privateKeyInput, publicKeyData, preparedKey, prepareSecretKey, secretBytes, createSecretKey, createPublicKey, createPrivateKey,
  // the names Node has for these
  prepareAsymmetricKey, kConsumePublic, kConsumePrivate, kCreatePublic, kCreatePrivate, getKeyObjectHandle: dataOf, getCryptoKeyHandle: (key) => slotsOf(key).data,
  CryptoKey, isCryptoKey, slotsOf, equalKeys, makeCryptoKey, kUsages, copyAlgorithm,
  Cloned_secret: shell('secret'), Cloned_public: shell('public'), Cloned_private: shell('private'), ClonedCryptoKey,
};
