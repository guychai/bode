'use strict';
// Hash, Hmac and crypto.hash() over the states of src/node_crypto.blood.
const { codes: { ERR_CRYPTO_HASH_FINALIZED, ERR_CRYPTO_HASH_UPDATE_FAILED, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateEncoding, validateString, validateObject, validateUint32 } = require('internal/validators');
const { normalizeEncoding } = require('internal/util');
const LazyTransform = require('internal/crypto/lazy_transform');
const { wrap, osslError, legacyDigest, hashId, hashInfo, requireDigest, getArrayBufferOrView, getStringOption, bytesOf, kHandle } = require('internal/crypto/util');

const leaked = new FinalizationRegistry((slot) => sys.cryptoHash(4, slot));
// Most hashes are finished soon after they were made. Only those that are not by the time that so many others were made are watched by the collector.
const kYoung = 32;
let young = [];
function watch() {
  const list = young;
  young = [];
  for (const h of list) h.watch();
}
const kWatched = Symbol('kWatched'), kSlot = Symbol('kSlot'), kResult = Symbol('kResult');
/** A state of the binding; it is given back when it is finished or when nobody can reach it. */
class HashHandle {
  constructor(slot, id, length) { this[kWatched] = false; this[kSlot] = slot; this[kResult] = undefined; this.id = id; this.length = length; if (young.push(this) >= kYoung) watch(); }
  watch() { if (this[kSlot] !== undefined) { this[kWatched] = true; leaked.register(this, this[kSlot], this); } }
  update(data, encoding) {
    if (typeof data === 'string' && encoding !== undefined && normalizeEncoding(encoding) !== 'utf8') data = Buffer.from(data, normalizeEncoding(encoding) ?? 'utf8');
    if (this[kSlot] === undefined) return false;
    sys.cryptoHash(1, this[kSlot], data);
    return true;
  }
  /** The digest; a second call gives the same bytes. */
  digest() { return Buffer.from(this.last()); }
  /** The same for a caller that lets nobody ask again. */
  last() {
    if (this[kSlot] !== undefined) {
      this[kResult] = wrap(sys.cryptoHash(2, this[kSlot], this.length));
      if (this[kWatched]) leaked.unregister(this);
      this[kSlot] = undefined;
    } else if (typeof this[kResult] === 'string') this[kResult] = Buffer.from(this[kResult], 'hex');
    return this[kResult];
  }
  /** `last` as text in hexadecimal. */
  lastHex() {
    if (this[kSlot] === undefined) return this.last().toString('hex');
    const text = this[kResult] = sys.cryptoHash(13, this[kSlot], this.length);
    if (this[kWatched]) leaked.unregister(this);
    this[kSlot] = undefined;
    return text;
  }
  /** Gives the state back without an answer. */
  drop() {
    if (this[kSlot] === undefined) return;
    if (this[kWatched]) leaked.unregister(this);
    sys.cryptoHash(4, this[kSlot]);
    this[kSlot] = undefined;
  }
  copy(length) { return new HashHandle(sys.cryptoHash(3, this[kSlot]), this.id, length ?? hashInfo(this.id).length); }
}
/** Encodes the output; an encoding nobody knows leaves it a Buffer. */
function encode(buf, encoding) {
  const name = encoding && normalizeEncoding(encoding);
  return name ? buf.toString(name) : buf;
}

let warned = false;
function warnShake(id) {
  if (warned || (id !== 13 && id !== 14) || process.noDeprecation) return;
  warned = true;
  process.emitWarning('Creating SHAKE128/256 digests without an explicit options.outputLength is deprecated.', 'DeprecationWarning', 'DEP0198');
}
const notSupported = () => new Error('Digest method not supported');
const notExtendable = (name, length) => new Error(`Output length ${length} is invalid for ${name}, which does not support XOF`);
/** The output length for an algorithm; anything but its own is an error unless it is extendable. */
function outputLength(id, length) {
  const { length: own, xof } = hashInfo(id);
  if (length === undefined || length === own) return own;
  if (!xof) throw osslError('EVP', 178, 'not XOF or invalid length');
  return length;
}
function cShakeParameter(value, name) {
  if (value === undefined) return undefined;
  value = getArrayBufferOrView(value, name);
  if (bytesOf(value).includes(0)) throw new ERR_INVALID_ARG_VALUE(name, value, 'must not contain NUL bytes');
  return value;
}

const kState = Symbol('kState'), kFinalized = Symbol('kFinalized');
function State() { this[kFinalized] = false; }
State.prototype = Object.prototype;
function Hash(algorithm, options) {
  if (!new.target) return new Hash(algorithm, options);
  const isCopy = algorithm instanceof HashHandle;
  if (!isCopy) validateString(algorithm, 'algorithm');
  let length = typeof options === 'object' && options !== null ? options.outputLength : undefined;
  if (length !== undefined) { validateUint32(length, 'options.outputLength'); length += 0; }
  if (isCopy) {
    this[kHandle] = algorithm.copy(length === undefined ? undefined : outputLength(algorithm.id, length));
  } else {
    // OpenSSL 3.5 has no cSHAKE digest that would take these
    const custom = options != null && [cShakeParameter(options.functionName, 'options.functionName'), cShakeParameter(options.customization, 'options.customization')].some((v) => v !== undefined);
    const id = hashId(algorithm);
    if (id === -1) throw legacyDigest();
    if (id === 0) throw notSupported();
    if (custom) throw notSupported();
    this[kHandle] = new HashHandle(sys.cryptoHash(0, id), id, outputLength(id, length));
    if (length === undefined) warnShake(id);
  }
  this[kState] = new State();
  Reflect.apply(LazyTransform, this, [options]);
}
Object.setPrototypeOf(Hash.prototype, LazyTransform.prototype);
Object.setPrototypeOf(Hash, LazyTransform);
Hash.prototype.copy = function copy(options) {
  if (this[kState][kFinalized]) throw new ERR_CRYPTO_HASH_FINALIZED();
  return new Hash(this[kHandle], options);
};
Hash.prototype._transform = function _transform(chunk, encoding, callback) {
  callback(this[kHandle].update(chunk, encoding) ? undefined : new ERR_CRYPTO_HASH_UPDATE_FAILED());
};
Hash.prototype._flush = function _flush(callback) {
  this.push(this[kHandle].digest());
  callback();
};
Hash.prototype.update = function update(data, encoding) {
  if (this[kState][kFinalized]) throw new ERR_CRYPTO_HASH_FINALIZED();
  if (typeof data === 'string') validateEncoding(data, encoding);
  else if (!ArrayBuffer.isView(data)) throw new ERR_INVALID_ARG_TYPE('data', ['string', 'Buffer', 'TypedArray', 'DataView'], data);
  if (!this[kHandle].update(data, encoding)) throw new ERR_CRYPTO_HASH_UPDATE_FAILED();
  return this;
};
Hash.prototype.digest = function digest(outputEncoding) {
  if (this[kState][kFinalized]) throw new ERR_CRYPTO_HASH_FINALIZED();
  const encoding = outputEncoding && `${outputEncoding}`;
  const ret = encoding === 'hex' ? this[kHandle].lastHex() : encode(this[kHandle].last(), encoding);
  this[kState][kFinalized] = true;
  return ret;
};

function Hmac(hmac, key, options) {
  if (!(this instanceof Hmac)) return new Hmac(hmac, key, options);
  validateString(hmac, 'hmac');
  const encoding = getStringOption(options, 'encoding');
  key = require('internal/crypto/keys').prepareSecretKey(key, encoding);
  const id = requireDigest(hmac);
  if (hashInfo(id).xof) throw new Error('error:00000000:lib(0)::reason(0)');
  this[kHandle] = new HashHandle(sys.cryptoHash(6, id, key), id, hashInfo(id).length);
  this[kState] = new State();
  Reflect.apply(LazyTransform, this, [options]);
}
/** HMAC in one go, with the hash by its number. */
function hmacDigest(id, key, data) { return wrap(sys.cryptoHash(7, id, key, data)); }
Object.setPrototypeOf(Hmac.prototype, LazyTransform.prototype);
Object.setPrototypeOf(Hmac, LazyTransform);
Hmac.prototype.update = Hash.prototype.update;
Hmac.prototype.digest = function digest(outputEncoding) {
  if (this[kState][kFinalized]) return encode(Buffer.from(''), outputEncoding);
  const encoding = outputEncoding && `${outputEncoding}`;
  const ret = encoding === 'hex' ? this[kHandle].lastHex() : encode(this[kHandle].last(), encoding);
  this[kState][kFinalized] = true;
  return ret;
};
Hmac.prototype._flush = function _flush(callback) {
  this.push(this[kHandle].digest());
  this[kState][kFinalized] = true;
  callback();
};
Hmac.prototype._transform = Hash.prototype._transform;

function hash(algorithm, input, options) {
  validateString(algorithm, 'algorithm');
  if (typeof input !== 'string' && !ArrayBuffer.isView(input)) throw new ERR_INVALID_ARG_TYPE('input', ['Buffer', 'TypedArray', 'DataView', 'string'], input);
  let encoding, length, custom = false;
  if (typeof options === 'string') encoding = options;
  else if (options !== undefined) {
    validateObject(options, 'options');
    ({ outputLength: length, outputEncoding: encoding } = options);
    custom = [cShakeParameter(options.functionName, 'options.functionName'), cShakeParameter(options.customization, 'options.customization')].some((v) => v !== undefined);
  }
  encoding ??= 'hex';
  if (encoding !== 'hex') {
    validateString(encoding, 'outputEncoding');
    const normalized = normalizeEncoding(encoding);
    if (normalized === undefined && encoding.toLowerCase() !== 'buffer') throw new ERR_INVALID_ARG_VALUE('outputEncoding', encoding);
    encoding = normalized ?? 'buffer';
  }
  if (length !== undefined) { validateUint32(length, 'outputLength'); length += 0; }
  const id = hashId(algorithm);
  if (length === undefined) warnShake(id);
  if (id === -1) throw length === undefined ? legacyDigest() : notExtendable(algorithm, length);
  if (id === 0) throw new Error(`Digest method ${algorithm} is not supported`);
  if (custom) throw new Error('Digest options are not supported');
  const { length: own, xof } = hashInfo(id);
  if (length !== undefined && length !== own && !xof) throw notExtendable(algorithm, length);
  if (encoding === 'hex') return sys.cryptoHash(14, id, input, length ?? own);
  return encode(wrap(sys.cryptoHash(5, id, input, length ?? own)), encoding);
}

module.exports = { hmacDigest, Hash, Hmac, hash, HashHandle };
