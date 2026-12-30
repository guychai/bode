'use strict';
// crypto.createMac(): HMAC, KMAC, CMAC, GMAC, Poly1305, SipHash and keyed BLAKE2 behind one class.
const { codes: { ERR_CRYPTO_MAC_FINALIZED, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateEncoding, validateObject, validateString, validateUint32 } = require('internal/validators');
const { normalizeEncoding } = require('internal/util');
const LazyTransform = require('internal/crypto/lazy_transform');
const { isKeyObject, secretBytes } = require('internal/crypto/keys');
const { findCipher } = require('internal/crypto/cipher');
const { wrap, isBytes, nativeError, cryptoError, osslError, unsupported, hashId, hashInfo, bytesOf, kHandle } = require('internal/crypto/util');

/** What each takes besides the key; the first ones are required. */
const kMacs = {
  __proto__: null,
  blake2bmac: ['customization', 'salt', 'outputLength'], blake2smac: ['customization', 'salt', 'outputLength'], cmac: ['cipher'], gmac: ['cipher', 'iv'], hmac: ['digest'],
  'kmac-128': ['customization', 'outputLength'], 'kmac-256': ['customization', 'outputLength'], kmac128: ['customization', 'outputLength'], kmac256: ['customization', 'outputLength'],
  poly1305: [], siphash: ['outputLength'],
};
const kMacNames = Object.keys(kMacs);

const badKey = () => osslError('PROV', 105, 'invalid key length');
const failed = () => cryptoError('OPERATION_FAILED', 'Failed to initialize MAC');
/** The slot of a new state and the calls that go on with it: [update op, finish(slot)], by binding function. */
function start(name, key, o) {
  const id = name.toLowerCase();
  const taken = kMacs[id];
  if (taken === undefined) throw nativeError(TypeError, 'ERR_CRYPTO_INVALID_MAC', `Invalid MAC: ${name}`);
  for (const n of ['digest', 'cipher']) if (taken.includes(n) && o[n] === undefined) throw required(`options.${n}`, id);
  if (id === 'gmac' && (o.iv === undefined || bytesOf(o.iv).length === 0)) throw nativeError(TypeError, 'ERR_INVALID_ARG_VALUE', "The property 'options.iv' must be non-empty for GMAC");
  for (const n of ['digest', 'cipher', 'iv', 'customization', 'salt', 'outputLength']) {
    if (o[n] !== undefined && !taken.includes(n)) throw nativeError(TypeError, 'ERR_INVALID_ARG_VALUE', `The property 'options.${n}' is not supported by MAC ${name}`);
  }
  const len = key.length;
  const mac = (kind, ...args) => ({ slot: sys.cryptoCipher(8, kind, key, ...args), update: (slot, d) => sys.cryptoCipher(9, slot, d), finish: (slot) => sys.cryptoCipher(10, slot) });
  switch (id) {
    case 'hmac': {
      const h = hashId(o.digest);
      if (h <= 0) throw unsupported();
      if (hashInfo(h).xof) throw failed();
      return { slot: sys.cryptoHash(6, h, key), update: (slot, d) => sys.cryptoHash(1, slot, d), finish: (slot) => sys.cryptoHash(2, slot, 0) };
    }
    case 'cmac': {
      const info = findCipher(o.cipher);
      if (info === undefined) throw unsupported();
      if (info.modeName !== 'cbc' || info.mode === 3) throw osslError('PROV', 125, 'invalid mode');
      if (len !== info.keyLength) throw osslError('EVP', 130, 'invalid key length');
      return mac(0, info.kind);
    }
    case 'gmac': {
      const info = findCipher(o.cipher);
      if (info === undefined) throw unsupported();
      if (info.modeName !== 'gcm') throw osslError('PROV', 125, 'invalid mode');
      if (len !== info.keyLength) throw badKey();
      return mac(1, bytesOf(o.iv), info.kind);
    }
    case 'poly1305':
      if (len !== 32) throw badKey();
      return mac(2);
    case 'siphash': {
      const n = o.outputLength ?? 16;
      if (len !== 16 || (n !== 0 && n !== 8 && n !== 16)) throw failed();
      if (n === 0) throw nativeError(TypeError, 'ERR_INVALID_ARG_VALUE', "The property 'options.outputLength' was not honored by MAC siphash");
      return mac(3, n === 16 ? 1 : 0);
    }
    case 'blake2bmac': case 'blake2smac': {
      const most = id === 'blake2bmac' ? 64 : 32, n = o.outputLength ?? most, custom = bytesOf(o.customization ?? Buffer.alloc(0)), salt = bytesOf(o.salt ?? Buffer.alloc(0));
      if (n < 1 || n > most) throw osslError('PROV', 113, 'not xof or invalid length');
      if (custom.length > most / 4) throw osslError('PROV', 111, 'invalid custom length');
      if (salt.length > most / 4) throw osslError('PROV', 112, 'invalid salt length');
      if (len < 1 || len > most) throw badKey();
      return mac(most === 64 ? 4 : 5, salt, custom, n);
    }
    default: {
      const wide = id.endsWith('256'), custom = bytesOf(o.customization ?? Buffer.alloc(0)), n = o.outputLength ?? (wide ? 64 : 32);
      if (custom.length > 512) throw osslError('PROV', 111, 'invalid custom length');
      if (len < 4 || len > 512) throw badKey();
      return { slot: sys.cryptoHash(8, wide ? 1 : 0, key, custom), update: (slot, d) => sys.cryptoHash(1, slot, d), finish: (slot) => sys.cryptoHash(9, slot, n, 0) };
    }
  }
}
function required(property, id) { return nativeError(TypeError, 'ERR_INVALID_ARG_VALUE', `The property '${property}' is required for ${id.toUpperCase()}`); }

const leaked = new FinalizationRegistry(({ slot, finish }) => finish(slot));
class MacHandle {
  #state;
  constructor(name, key, options) { this.#state = start(name, key, options); leaked.register(this, this.#state, this); }
  update(data, encoding) {
    if (typeof data === 'string') data = Buffer.from(data, normalizeEncoding(encoding) ?? 'utf8');
    this.#state.update(this.#state.slot, data);
  }
  final() { leaked.unregister(this); return wrap(this.#state.finish(this.#state.slot)); }
}

function checkName(value, name) {
  validateString(value, name);
  if (value.length === 0 || value.includes('\0')) throw new ERR_INVALID_ARG_VALUE(name, value, 'must be non-empty and contain no NUL bytes');
  return value;
}
function checkBytes(value, name) {
  if (!isBytes(value)) throw new ERR_INVALID_ARG_TYPE(name, ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], value);
  return value;
}
function checkOptions(options) {
  const out = {};
  if (options === undefined) return out;
  validateObject(options, 'options');
  for (const [n, check] of [['digest', checkName], ['cipher', checkName], ['iv', checkBytes], ['customization', checkBytes], ['salt', checkBytes], ['outputLength', (v, name) => { validateUint32(v, name); return v; }]]) {
    const v = options[n];
    if (v !== undefined) out[n] = check(v, `options.${n}`);
  }
  return out;
}
function checkKey(key) {
  if (isKeyObject(key) ? key.type !== 'secret' : !isBytes(key)) throw new ERR_INVALID_ARG_TYPE('key', ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView', 'KeyObject'], key);
  return isKeyObject(key) ? secretBytes(key) : bytesOf(key);
}

const kFinalized = Symbol('kFinalized');
function Mac(algorithm, key, options) {
  if (!new.target) return new Mac(algorithm, key, options);
  const name = checkName(algorithm, 'algorithm'), o = checkOptions(options);
  this[kHandle] = new MacHandle(name, checkKey(key), o);
  this[kFinalized] = false;
  Reflect.apply(LazyTransform, this, [options]);
}
Object.setPrototypeOf(Mac.prototype, LazyTransform.prototype);
Object.setPrototypeOf(Mac, LazyTransform);
function finish(mac) { mac[kFinalized] = true; return mac[kHandle].final(); }
Mac.prototype._transform = function _transform(chunk, encoding, callback) {
  if (this[kFinalized]) { callback(new ERR_CRYPTO_MAC_FINALIZED()); return; }
  this[kHandle].update(chunk, encoding);
  callback();
};
Mac.prototype._flush = function _flush(callback) {
  if (this[kFinalized]) { callback(new ERR_CRYPTO_MAC_FINALIZED()); return; }
  const out = finish(this);
  if (out.length !== 0) this.push(out);
  callback();
};
Mac.prototype.update = function update(data, encoding) {
  if (this[kFinalized]) throw new ERR_CRYPTO_MAC_FINALIZED();
  if (typeof data === 'string') {
    if (encoding !== undefined) {
      validateString(encoding, 'inputEncoding');
      const name = normalizeEncoding(encoding);
      if (name === undefined) throw new ERR_INVALID_ARG_VALUE('inputEncoding', encoding);
      validateEncoding(data, encoding = name);
    }
  } else if (!ArrayBuffer.isView(data)) throw new ERR_INVALID_ARG_TYPE('data', ['string', 'Buffer', 'TypedArray', 'DataView'], data);
  this[kHandle].update(data, encoding);
  return this;
};
Mac.prototype.final = function final(outputEncoding) {
  if (this[kFinalized]) throw new ERR_CRYPTO_MAC_FINALIZED();
  let name = 'buffer';
  if (outputEncoding !== undefined) {
    validateString(outputEncoding, 'outputEncoding');
    if (outputEncoding.toLowerCase() !== 'buffer') name = normalizeEncoding(outputEncoding);
    if (name === undefined) throw new ERR_INVALID_ARG_VALUE('outputEncoding', outputEncoding);
  }
  const out = finish(this);
  return name === 'buffer' ? out : out.toString(name);
};

module.exports = { Mac, kMacNames };
