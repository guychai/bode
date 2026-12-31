'use strict';
// Cipheriv and Decipheriv over the states of src/crypto_cipher.blood.
const { codes: { ERR_CRYPTO_INVALID_STATE, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_MISSING_ARGS, ERR_UNKNOWN_ENCODING } } = require('internal/errors');
const { validateEncoding, validateObject, validateOneOf, validateString, validateUint32 } = require('internal/validators');
const { normalizeEncoding, kEmptyObject } = require('internal/util');
const LazyTransform = require('internal/crypto/lazy_transform');
const { StringDecoder } = require('string_decoder');
const { prepareSecretKey } = require('internal/crypto/keys');
const { wrap, nativeError, cryptoError, osslError, osslText, unsupported, getArrayBufferOrView, getStringOption, bytesOf, kHandle, perform } = require('internal/crypto/util');
const { isView } = ArrayBuffer;

// ---- the table: [names, mode (M_* of crypto_cipher.blood), name of the mode, key length, iv length, block size, NID, block cipher (K_* of crypto_blocks.blood)]

const kInfos = [], kByName = { __proto__: null }, kByNid = { __proto__: null };
function add(names, mode, modeName, keyLength, ivLength, blockSize, nid, kind = 0, oid = undefined) {
  const info = { name: names[0], mode, modeName, keyLength, ivLength, blockSize, nid, kind, oid };
  kInfos.push(names);
  for (const n of names) kByName[n.toLowerCase()] = info;
  if (nid) kByNid[nid] = info;
  if (oid) kByName[oid] = info;
}
[128, 192, 256].forEach((bits, i) => {
  const n = `aes-${bits}`, k = bits / 8, id = `id-aes${bits}`, nid = (...ns) => ns[i];
  add([`${n}-cbc`, `aes${bits}`], 2, 'cbc', k, 16, 16, nid(419, 423, 427));
  add([`${n}-cbc-cts`], 3, 'cbc', k, 16, 16);
  add([`${id}-ccm`, `${n}-ccm`], 10, 'ccm', k, 12, 1, nid(896, 899, 902));
  add([`${n}-cfb`], 5, 'cfb', k, 16, 1, nid(421, 425, 429));
  add([`${n}-cfb1`], 7, 'cfb', k, 16, 1, nid(650, 651, 652));
  add([`${n}-cfb8`], 6, 'cfb', k, 16, 1, nid(653, 654, 655));
  add([`${n}-ctr`], 4, 'ctr', k, 16, 1, nid(904, 905, 906));
  add([`${n}-ecb`], 1, 'ecb', k, 0, 16, nid(418, 422, 426));
  add([`${id}-gcm`, `${n}-gcm`], 9, 'gcm', k, 12, 1, nid(895, 898, 901));
  add([`${n}-gcm-siv`], 18, 'gcm-siv', k, 12, 1);
  add([`${n}-ocb`], 11, 'ocb', k, 12, 16, nid(958, 959, 960));
  add([`${n}-ofb`], 8, 'ofb', k, 16, 1, nid(420, 424, 428));
  add([`${n}-siv`], 17, 'siv', 2 * k, 0, 1);
  add([`${id}-wrap`, `${n}-wrap`, `aes${bits}-wrap`], 13, 'wrap', k, 8, 8, nid(788, 789, 790));
  add([`${n}-wrap-inv`, `aes${bits}-wrap-inv`], 15, 'wrap', k, 8, 8);
  add([`${id}-wrap-pad`, `${n}-wrap-pad`, `aes${bits}-wrap-pad`], 14, 'wrap', k, 4, 8, nid(897, 900, 903));
  add([`${n}-wrap-pad-inv`, `aes${bits}-wrap-pad-inv`], 16, 'wrap', k, 4, 8);
  if (bits !== 192) add([`${n}-xts`], 12, 'xts', 2 * k, 16, 1, nid(913, 0, 914));
});
add(['chacha20'], 19, 'stream', 32, 16, undefined, 1019);
add(['chacha20-poly1305'], 20, 'stream', 32, 12, undefined, 1018);
for (const [n, k, ecb, cbc, cfb, ofb] of [['des-ede', 16, 32, 43, 60, 62], ['des-ede3', 24, 33, 44, 61, 63]]) {
  add([n, `${n}-ecb`], 1, 'ecb', k, 0, 8, ecb, 1);
  add(k === 24 ? [`${n}-cbc`, 'des3'] : [`${n}-cbc`], 2, 'cbc', k, 8, 8, cbc, 1);
  add([`${n}-cfb`], 5, 'cfb', k, 8, 1, cfb, 1);
  add([`${n}-ofb`], 8, 'ofb', k, 8, 1, ofb, 1);
}
add(['des-ede3-cfb1'], 7, 'cfb', 24, 8, 1, 658, 1);
add(['des-ede3-cfb8'], 6, 'cfb', 24, 8, 1, 659, 1);
add(['id-smime-alg-CMS3DESwrap', 'des3-wrap'], 21, 'wrap', 24, 0, 8, 246, 1);
// ARIA, Camellia and SM4
[128, 192, 256].forEach((bits, i) => {
  const k = bits / 8, a = `aria-${bits}`, c = `camellia-${bits}`, oid = (n) => `1.2.410.200046.1.1.${n}`, cam = (n) => `0.3.4401.5.3.1.9.${20 * i + n}`;
  [['ecb', 1, 0, 16], ['cbc', 2, 16, 16], ['cfb', 5, 16, 1], ['ofb', 8, 16, 1], ['ctr', 4, 16, 1]].forEach(([m, mode, iv, block], j) => {
    add(m === 'cbc' ? [`${a}-cbc`, `aria${bits}`] : [`${a}-${m}`], mode, m, k, iv, block, 1065 + 5 * i + j, 2, oid(5 * i + j + 1));
  });
  add([`${a}-cfb1`], 7, 'cfb', k, 16, 1, 1080 + i, 2);
  add([`${a}-cfb8`], 6, 'cfb', k, 16, 1, 1083 + i, 2);
  add([`${a}-gcm`], 9, 'gcm', k, 12, 1, 1123 + i, 2, oid(34 + i));
  add([`${a}-ccm`], 10, 'ccm', k, 12, 1, 1120 + i, 2, oid(37 + i));
  add([`${c}-cbc`, `camellia${bits}`], 2, 'cbc', k, 16, 16, 751 + i, 3, `1.2.392.200011.61.1.1.1.${i + 2}`);
  add([`${c}-cbc-cts`], 3, 'cbc', k, 16, 16, 0, 3);
  add([`${c}-ecb`], 1, 'ecb', k, 0, 16, 754 + i, 3, cam(1));
  add([`${c}-cfb`], 5, 'cfb', k, 16, 1, 757 + i, 3, cam(4));
  add([`${c}-cfb1`], 7, 'cfb', k, 16, 1, 760 + i, 3);
  add([`${c}-cfb8`], 6, 'cfb', k, 16, 1, 763 + i, 3);
  add([`${c}-ofb`], 8, 'ofb', k, 16, 1, 766 + i, 3, cam(3));
  add([`${c}-ctr`], 4, 'ctr', k, 16, 1, 963 + 4 * i, 3, cam(9));
});
[['ecb', 1, 0, 16, 1133, 1], ['cbc', 2, 16, 16, 1134, 2, 'sm4'], ['ofb', 8, 16, 1, 1135, 3, 'sm4-ofb128'], ['cfb', 5, 16, 1, 1137, 4, 'sm4-cfb128'], ['ctr', 4, 16, 1, 1139, 7], ['gcm', 9, 12, 1, 0, 8], ['ccm', 10, 12, 1, 0, 9], ['xts', 12, 16, 1, 0, 10]]
  .forEach(([m, mode, iv, block, nid, n, alias]) => add(alias ? [`sm4-${m}`, alias] : [`sm4-${m}`], mode, m, m === 'xts' ? 32 : 16, iv, block, nid, 4, `1.2.156.10197.1.104.${n}`));
// these have numbers that find them, which they do not tell themselves
for (const [nid, name] of [[1198, 'aes-128-siv'], [1199, 'aes-192-siv'], [1200, 'aes-256-siv'], [1248, 'sm4-gcm'], [1249, 'sm4-ccm'], [1290, 'sm4-xts']]) kByNid[nid] = kByName[name];
// by object identifier too
[128, 192, 256].forEach((bits, i) => ['ecb', 'cbc', 'ofb', 'cfb', 'wrap', 'gcm', 'ccm', 'wrap-pad'].forEach((m, j) => { kByName[`2.16.840.1.101.3.4.1.${20 * i + j + 1}`] = kByName[`aes-${bits}-${m}`]; }));
kByName['1.2.840.113549.3.7'] = kByName['des-ede3-cbc'];
kByName['1.2.840.113549.1.9.16.3.6'] = kByName['des3-wrap'];
const kCipherNames = kInfos.flat().map((n) => n.toLowerCase()).sort();
/** Known to OpenSSL's legacy provider only. */
const kLegacyCipher = /^(bf|blowfish|cast5?|des|desx|idea|rc2|rc4|seed)(-(40|56|64|128))?(-?(cbc|cfb1?|cfb8|cfb64|ecb|ofb))?$|^rc4-hmac-md5$/;

const kCcm = 10, kSiv = 17, kGcmSiv = 18, kPoly = 20;
const isAuthenticated = (mode) => (mode >= 9 && mode <= 11) || mode === kSiv || mode === kGcmSiv || mode === kPoly;
const findCipher = (name) => (typeof name === 'number' ? kByNid[name] : kByName[name.toLowerCase()]);
/** Whether a cipher can take an iv of that length. */
function ivFits(info, n) {
  switch (info.mode) {
    case 9: return n >= 1 && n <= 128;
    case kCcm: return n >= 7 && n <= 13;
    case 11: return n >= 1 && n <= 15;
    default: return n === info.ivLength;
  }
}
/** Whether an authenticated cipher can have tags of that length. A tag of no bytes would check nothing. */
function tagFits(mode, n) {
  switch (mode) {
    case 9: return n === 4 || n === 8 || (n >= 12 && n <= 16);
    case kCcm: return n >= 4 && n <= 16 && n % 2 === 0;
    case kSiv: case kGcmSiv: return n === 16;
    default: return n >= 1 && n <= 16;
  }
}

// ---- a state of the binding

const kStateText = 'Trying to add data in unsupported state', kAuthText = 'Unsupported state or unable to authenticate data';
const leaked = new FinalizationRegistry((slot) => sys.cryptoCipher(7, slot));

class CipherHandle {
  #slot;
  #tag;
  constructor(encrypt, name, key, iv, authTagLength = -1, ctsMode = undefined, xtsStandard = undefined) {
    const info = findCipher(name);
    if (info === undefined) throw kLegacyCipher.test(name.toLowerCase()) ? unsupported([osslText('EVP', 0x8010C, 'unsupported')]) : cryptoError('UNKNOWN_CIPHER');
    this.info = info;
    this.encrypt = encrypt;
    const { mode } = info;
    this.auth = isAuthenticated(mode);
    key = bytesOf(key);
    iv = iv === null ? null : bytesOf(iv);
    if (iv === null ? info.ivLength !== 0 : !ivFits(info, iv.length)) throw cryptoError('INVALID_IV');
    if (this.auth) {
      if (authTagLength === -1) {
        if (mode === kCcm || mode === 11) throw cryptoError('INVALID_AUTH_TAG', `authTagLength required for ${name}`);
        authTagLength = 16;
      } else if (!tagFits(mode, authTagLength)) throw cryptoError('INVALID_AUTH_TAG', `Invalid authentication tag length: ${authTagLength}`);
      this.maxMessage = mode === kCcm ? { 12: 16777215, 13: 65535 }[iv.length] ?? 2147483647 : Infinity;
    }
    if (key.length !== info.keyLength) throw cryptoError('INVALID_KEYLEN');
    if (ctsMode !== undefined && mode !== 3) throw cryptoError('UNSUPPORTED_OPERATION', `${name} does not support the ctsMode option`);
    if (xtsStandard !== undefined && (mode !== 12 || info.kind !== 4)) throw cryptoError('UNSUPPORTED_OPERATION', `${name} does not support the xtsStandard option`);
    if (mode === 12 && info.kind === 0 && encrypt && sys.cryptoEqual(key.subarray(0, key.length / 2), key.subarray(key.length / 2))) throw osslError('PROV', 149, 'xts duplicated keys');
    // wrapping with triple DES makes its own iv
    if (mode === 21) iv = encrypt ? require('internal/util').randomBytes(8) : Buffer.alloc(8);
    this.tagLength = this.auth ? authTagLength : 16;
    this.#slot = sys.cryptoCipher(0, mode, info.kind, encrypt ? 1 : 0, key, iv ?? '', this.tagLength, ctsMode !== undefined ? +ctsMode[2] : mode === 12 && info.kind === 4 && xtsStandard !== 'IEEE' ? 4 : 1);
    leaked.register(this, this.#slot, this);
  }
  #checkLength(n) { if (n > this.maxMessage) throw cryptoError('INVALID_MESSAGELEN'); }
  update(data, encoding) { return perform(this.updateSteps(typeof data === 'string' ? Buffer.from(data, normalizeEncoding(encoding) ?? 'utf8') : data)); }
  /** The same for a computation with steps. */
  * updateSteps(data) {
    if (this.#slot === undefined || data.byteLength >= 0x7fffffff) throw new Error(kStateText);
    const { mode } = this.info;
    if (mode === kCcm) {
      this.#checkLength(data.byteLength);
      // (OpenSSL starts anew for nothing at all behind a message, and gives a tag that fits neither)
      if (this.encrypt && this.started && !this.failed && data.byteLength === 0) return Buffer.alloc(0);
      if (this.announced !== undefined && data.byteLength !== this.announced) {
        const first = !this.started;
        this.started = this.failed = true;
        if (!this.encrypt && first) return Buffer.alloc(0);
      }
    }
    // the tweaks of XTS are safe for units of 2 ** 20 blocks (IEEE 1619, 5.1)
    if (mode === 12 && data.byteLength > 2 ** 24) throw new Error(kStateText);
    // the modes that check before they answer remember a failure for final()
    const checks = !this.encrypt && (mode === kCcm || mode === kSiv || mode === kGcmSiv);
    this.started = true;
    if (this.info.modeName === 'wrap' && this.encrypt && data.byteLength === 0) {
      // one key is wrapped and no more, be it one of no bytes
      if (this.wrapped) throw new Error(kStateText);
      this.nothing = this.wrapped = true;
      return Buffer.alloc(0);
    }
    if (checks && !this.failed && !this.tagSet) { this.failed = true; return Buffer.alloc(0); }
    const r = this.failed || this.nothing ? -1 : yield [sys.cryptoCipher, 1, this.#slot, data];
    if (typeof r !== 'number') { this.wrapped = true; return wrap(r); }
    if (r === -4) { this.failed = true; return Buffer.alloc(0); }
    // there is one message, and no tag for the part of it that was taken
    if (mode === kCcm && this.encrypt) this.failed = true;
    throw new Error(kStateText);
  }
  final() {
    if (this.#slot === undefined) throw nativeError(Error, 'ERR_CRYPTO_INVALID_STATE', 'Invalid state');
    // these must be told about an empty message: without update() nothing was checked
    const { mode } = this.info;
    const r = this.failed || ((mode === kSiv || mode === kGcmSiv || (mode === kCcm && (!this.encrypt || this.announced > 0))) && !this.started) ? -4 : this.nothing ? new ArrayBuffer(0) : sys.cryptoCipher(2, this.#slot);
    if (typeof r !== 'number' && this.encrypt && this.auth) this.#tag = wrap(sys.cryptoCipher(5, this.#slot));
    sys.cryptoCipher(7, this.#slot);
    leaked.unregister(this);
    this.#slot = undefined;
    if (typeof r !== 'number') return wrap(r);
    if (r === -2) throw osslError('PROV', 107, 'wrong final block length', [osslText('PROV', 107, 'wrong final block length')]);
    if (r === -3) throw osslError('PROV', 100, 'bad decrypt', [osslText('PROV', 100, 'bad decrypt')]);
    throw new Error(this.auth ? kAuthText : 'Unsupported state');
  }
  setAutoPadding(on) {
    if (this.#slot === undefined) return false;
    sys.cryptoCipher(6, this.#slot, on ? 1 : 0);
    return true;
  }
  getAuthTag() { return this.#tag && Buffer.from(this.#tag); }
  setAuthTag(tag) {
    if (this.#slot === undefined || !this.auth || this.encrypt || this.tagSet) return false;
    tag = bytesOf(tag);
    if (this.started && (this.info.mode === kSiv || this.info.mode === kGcmSiv)) return false;
    if (tag.length !== this.tagLength) throw cryptoError('INVALID_AUTH_TAG', `Invalid authentication tag length: ${tag.length}`);
    if (sys.cryptoCipher(4, this.#slot, tag) === -1) return false;
    return this.tagSet = true;
  }
  setAAD(data, plaintextLength) {
    if (this.#slot === undefined || !this.auth) return false;
    if (this.info.mode === kCcm) {
      if (plaintextLength < 0) throw nativeError(TypeError, 'ERR_MISSING_ARGS', 'options.plaintextLength required for CCM mode with AAD');
      this.#checkLength(plaintextLength);
      this.announced = plaintextLength;
    }
    return typeof sys.cryptoCipher(3, this.#slot, bytesOf(data)) !== 'number';
  }
}

// ---- the classes

function getDecoder(decoder, encoding) {
  const name = normalizeEncoding(encoding);
  decoder ||= new StringDecoder(encoding);
  if (decoder.encoding !== name) {
    if (name === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
    throw new ERR_INVALID_ARG_VALUE('outputEncoding', encoding, `cannot be changed from '${decoder.encoding}'`);
  }
  return decoder;
}
function getUIntOption(options, key) {
  const value = options?.[key];
  if (value == null) return -1;
  if (value >>> 0 !== value) throw new ERR_INVALID_ARG_VALUE(`options.${key}`, value);
  return value;
}
function init(self, cipher, key, options, encrypt, iv) {
  validateString(cipher, 'cipher');
  key = prepareSecretKey(key, getStringOption(options, 'encoding'));
  iv = iv === null ? null : getArrayBufferOrView(iv, 'iv');
  const authTagLength = getUIntOption(options, 'authTagLength');
  const ctsMode = getStringOption(options, 'ctsMode') ?? undefined, xtsStandard = getStringOption(options, 'xtsStandard') ?? undefined;
  if (ctsMode !== undefined) validateOneOf(ctsMode, 'options.ctsMode', ['CS1', 'CS2', 'CS3']);
  if (xtsStandard !== undefined) validateOneOf(xtsStandard, 'options.xtsStandard', ['GB', 'IEEE']);
  self[kHandle] = new CipherHandle(encrypt, cipher, key, iv, authTagLength, ctsMode, xtsStandard);
  self._decoder = null;
  Reflect.apply(LazyTransform, self, [options]);
}
function Cipheriv(cipher, key, iv, options) {
  if (!(this instanceof Cipheriv)) return new Cipheriv(cipher, key, iv, options);
  init(this, cipher, key, options, true, iv);
}
function Decipheriv(cipher, key, iv, options) {
  if (!(this instanceof Decipheriv)) return new Decipheriv(cipher, key, iv, options);
  init(this, cipher, key, options, false, iv);
}
function _transform(chunk, encoding, callback) {
  this.push(this[kHandle].update(chunk, encoding));
  callback();
}
function _flush(callback) {
  try { this.push(this[kHandle].final()); } catch (e) { callback(e); return; }
  callback();
}
function update(data, inputEncoding, outputEncoding) {
  if (typeof data === 'string') validateEncoding(data, inputEncoding);
  else if (!isView(data)) throw new ERR_INVALID_ARG_TYPE('data', ['string', 'Buffer', 'TypedArray', 'DataView'], data);
  const out = this[kHandle].update(data, inputEncoding);
  if (!outputEncoding || outputEncoding === 'buffer') return out;
  this._decoder = getDecoder(this._decoder, outputEncoding);
  return this._decoder.write(out);
}
function final(outputEncoding) {
  const out = this[kHandle].final();
  if (!outputEncoding || outputEncoding === 'buffer') return out;
  this._decoder = getDecoder(this._decoder, outputEncoding);
  return this._decoder.end(out);
}
function setAutoPadding(ap) {
  if (!this[kHandle].setAutoPadding(!!ap)) throw new ERR_CRYPTO_INVALID_STATE('setAutoPadding');
  return this;
}
function getAuthTag() {
  const tag = this[kHandle].getAuthTag();
  if (tag === undefined) throw new ERR_CRYPTO_INVALID_STATE('getAuthTag');
  return tag;
}
function setAuthTag(tagbuf, encoding) {
  tagbuf = getArrayBufferOrView(tagbuf, 'buffer', encoding);
  if (!this[kHandle].setAuthTag(tagbuf)) throw new ERR_CRYPTO_INVALID_STATE('setAuthTag');
  return this;
}
function setAAD(aadbuf, options) {
  const encoding = getStringOption(options, 'encoding'), plaintextLength = getUIntOption(options, 'plaintextLength');
  aadbuf = getArrayBufferOrView(aadbuf, 'aadbuf', encoding);
  if (!this[kHandle].setAAD(aadbuf, plaintextLength)) throw new ERR_CRYPTO_INVALID_STATE('setAAD');
  return this;
}
for (const C of [Cipheriv, Decipheriv]) {
  Object.setPrototypeOf(C.prototype, LazyTransform.prototype);
  Object.setPrototypeOf(C, LazyTransform);
  Object.assign(C.prototype, { _transform, _flush, update, final, setAutoPadding }, C === Cipheriv ? { getAuthTag } : { setAuthTag }, { setAAD });
}

function getCipherInfo(nameOrNid, options = kEmptyObject) {
  validateObject(options, 'options');
  const { keyLength, ivLength } = options;
  if (keyLength !== undefined) validateUint32(keyLength, 'options.keyLength');
  if (ivLength !== undefined) validateUint32(ivLength, 'options.ivLength');
  if (typeof nameOrNid !== 'string' && typeof nameOrNid !== 'number') throw new ERR_INVALID_ARG_TYPE('nameOrNid', ['string', 'number'], nameOrNid);
  const info = findCipher(nameOrNid);
  if (info === undefined || (keyLength !== undefined && keyLength !== info.keyLength) || (ivLength !== undefined && !ivFits(info, ivLength))) return undefined;
  return {
    __proto__: null, mode: info.modeName, name: info.name.toLowerCase(), nid: info.nid || undefined, keyLength: info.keyLength, blockSize: info.blockSize,
    ivLength: info.ivLength === 0 ? undefined : ivLength ?? info.ivLength,
  };
}

module.exports = { Cipheriv, Decipheriv, getCipherInfo, kCipherNames, findCipher, CipherHandle, getUIntOption };
