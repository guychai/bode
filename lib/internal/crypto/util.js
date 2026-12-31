'use strict';
// What the crypto modules share: algorithm names, OpenSSL-style errors, byte arguments and jobs.
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { validateString } = require('internal/validators');
const { isAnyArrayBuffer, isTypedArray } = require('util/types');

const FastBuffer = Buffer[Symbol.species];
/** A Buffer over an ArrayBuffer made by the binding. */
const wrap = (ab) => new FastBuffer(ab);
const { isView } = ArrayBuffer;
const isBytes = (v) => isView(v) || isAnyArrayBuffer(v);

// ---- errors

function nativeError(Base, code, message) {
  const e = new Base(message);
  e.code = code;
  return e;
}
/** Errors that Node raises from C++, with fixed texts. */
const kNative = {
  __proto__: null,
  INVALID_AUTH_TAG: [TypeError, 'Invalid authentication tag'], INVALID_COUNTER: [TypeError, 'Invalid counter'], INVALID_CURVE: [TypeError, 'Invalid EC curve name'],
  INVALID_DIGEST: [TypeError, 'Invalid digest'], INVALID_IV: [TypeError, 'Invalid initialization vector'], INVALID_JWK: [TypeError, 'Invalid JWK format'],
  INVALID_KEYLEN: [RangeError, 'Invalid key length'], INVALID_KEYPAIR: [RangeError, 'Invalid key pair'], INVALID_KEYTYPE: [RangeError, 'Invalid key type'],
  INVALID_MESSAGELEN: [RangeError, 'Invalid message length'], INVALID_SCRYPT_PARAMS: [RangeError, 'Invalid scrypt params'],
  JWK_UNSUPPORTED_CURVE: [Error, 'Unsupported JWK EC curve'], JWK_UNSUPPORTED_KEY_TYPE: [Error, 'Unsupported JWK Key Type.'], OPERATION_FAILED: [Error, 'Operation failed'],
  TIMING_SAFE_EQUAL_LENGTH: [RangeError, 'Input buffers must have the same byte length'], UNKNOWN_CIPHER: [Error, 'Unknown cipher'], UNKNOWN_DH_GROUP: [Error, 'Unknown DH group'],
  UNSUPPORTED_OPERATION: [Error, 'Unsupported crypto operation'],
};
/** cryptoError('INVALID_KEYLEN') is ERR_CRYPTO_INVALID_KEYLEN; `message` replaces the usual text. */
function cryptoError(name, message = undefined) {
  const [Base, text] = kNative[name];
  return nativeError(Base, `ERR_CRYPTO_${name}`, message ?? text);
}

/** Libraries of OpenSSL: number, name in messages, part of the code. */
const kLibs = {
  __proto__: null,
  BN: [3, 'bignum routines'], RSA: [4, 'rsa routines'], DH: [5, 'Diffie-Hellman routines'], EVP: [6, 'digital envelope routines'], OBJ: [8, 'object identifier routines'],
  PEM: [9, 'PEM routines'], DSA: [10, 'dsa routines'], X509: [11, 'x509 certificate routines'], ASN1: [13, 'asn1 encoding routines'], CRYPTO: [15, 'common libcrypto routines'],
  EC: [16, 'elliptic curve routines'], SSL: [20, 'SSL routines'], PKCS12: [35, 'PKCS12 routines'], OSSL_STORE: [44, 'STORE routines'], PROV: [57, 'Provider routines'], DECODER: [60, 'DECODER routines'],
};
/** The text of an OpenSSL error: library, reason number, reason. */
function osslText(lib, number, reason) {
  const [n, name] = kLibs[lib];
  return `error:${(n * 0x800000 + number).toString(16).toUpperCase().padStart(8, '0')}:${name}::${reason}`;
}
/** An error like those Node makes of OpenSSL's; `more` are the texts of further errors in its queue. */
function osslError(lib, number, reason, more = undefined) {
  const e = new Error(osslText(lib, number, reason));
  if (more) e.opensslErrorStack = more;
  e.library = kLibs[lib][1];
  e.reason = reason;
  e.code = `ERR_OSSL_${lib === 'PROV' || lib === 'DECODER' ? '' : `${lib}_`}${reason.replaceAll(' ', '_').toUpperCase()}`;
  return e;
}
/** An error of a key derivation or similar job: its own text, with the OpenSSL error behind it. */
function jobError(message, cause = undefined) {
  if (cause === undefined) return new Error(message);
  const e = new Error(message);
  e.opensslErrorStack = [cause.message];
  for (const k of ['library', 'reason', 'code']) e[k] = cause[k];
  return e;
}
const unsupported = (more = undefined) => osslError('EVP', 0x8010C, 'unsupported', more);
/** What a digest or cipher of the legacy provider gives. */
const legacyDigest = () => unsupported([osslText('EVP', 134, 'initialization error')]);

// ---- digests: numbers as in src/crypto_hash.blood

const kHashIds = { __proto__: null };
/** Every name OpenSSL 3.5 knows them by, in the order getHashes() gives. */
const kHashNames = [
  ['RSA-MD5', 1], ['RSA-RIPEMD160', 15], ['RSA-SHA1', 2], ['RSA-SHA1-2', 2], ['RSA-SHA224', 3], ['RSA-SHA256', 4], ['RSA-SHA3-224', 9], ['RSA-SHA3-256', 10], ['RSA-SHA3-384', 11],
  ['RSA-SHA3-512', 12], ['RSA-SHA384', 5], ['RSA-SHA512', 6], ['RSA-SHA512/224', 7], ['RSA-SHA512/256', 8], ['RSA-SM3', 18], ['blake2b-512', 16], ['blake2b512', 16], ['blake2s-256', 17],
  ['blake2s256', 17], ['id-rsassa-pkcs1-v1_5-with-sha3-224', 9], ['id-rsassa-pkcs1-v1_5-with-sha3-256', 10], ['id-rsassa-pkcs1-v1_5-with-sha3-384', 11],
  ['id-rsassa-pkcs1-v1_5-with-sha3-512', 12], ['keccak-224', 21], ['keccak-256', 22], ['keccak-384', 23], ['keccak-512', 24], ['keccak-kmac-128', 25], ['keccak-kmac-256', 26],
  ['keccak-kmac128', 25], ['keccak-kmac256', 26], ['md5', 1], ['md5-sha1', 19], ['md5WithRSAEncryption', 1], ['ripemd', 15], ['ripemd-160', 15], ['ripemd160', 15], ['ripemd160WithRSA', 15],
  ['rmd160', 15], ['sha-1', 2], ['sha-224', 3], ['sha-256', 4], ['sha-256/192', 20], ['sha-384', 5], ['sha-512', 6], ['sha-512/224', 7], ['sha-512/256', 8], ['sha1', 2],
  ['sha1WithRSAEncryption', 2], ['sha2-224', 3], ['sha2-256', 4], ['sha2-256/192', 20], ['sha2-384', 5], ['sha2-512', 6], ['sha2-512/224', 7], ['sha2-512/256', 8], ['sha224', 3],
  ['sha224WithRSAEncryption', 3], ['sha256', 4], ['sha256-192', 20], ['sha256WithRSAEncryption', 4], ['sha3-224', 9], ['sha3-256', 10], ['sha3-384', 11], ['sha3-512', 12], ['sha384', 5],
  ['sha384WithRSAEncryption', 5], ['sha512', 6], ['sha512-224', 7], ['sha512-224WithRSAEncryption', 7], ['sha512-256', 8], ['sha512-256WithRSAEncryption', 8], ['sha512WithRSAEncryption', 6],
  ['shake-128', 13], ['shake-256', 14], ['shake128', 13], ['shake256', 14], ['sm3', 18], ['sm3WithRSAEncryption', 18], ['ssl3-md5', 1], ['ssl3-sha1', 2],
];
for (const [name, id] of kHashNames) kHashIds[name.toLowerCase()] = id;
kHashIds.dss1 = 2;
/** In OpenSSL's legacy provider, or known by name only. */
const kLegacyHashes = new Set(['md4', 'rsa-md4', 'md4withrsaencryption', 'whirlpool', 'mdc2', 'rsa-mdc2', 'mdc2withrsa']);
/** The number of a digest; 0 when unknown, -1 for one of the legacy provider. */
function hashId(name) {
  const key = `${name}`.toLowerCase();
  return kHashIds[key] ?? (kLegacyHashes.has(key) ? -1 : 0);
}
/** The number of a digest, or ERR_CRYPTO_INVALID_DIGEST. */
function requireDigest(name) {
  const id = hashId(name);
  if (id === -1) throw unsupported();
  if (id === 0) throw cryptoError('INVALID_DIGEST', `Invalid digest: ${name}`);
  return id;
}
/** The usual name of a digest, by number. */
const kCanonical = [, 'md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha512-224', 'sha512-256', 'sha3-224', 'sha3-256', 'sha3-384', 'sha3-512', 'shake128', 'shake256', 'ripemd160', 'blake2b512', 'blake2s256', 'sm3', 'md5-sha1'];
const hashInfos = [];
/** Digest length, block length and whether the output is extendable. */
function hashInfo(id) {
  if (hashInfos[id] === undefined) { const [length, block, xof] = sys.cryptoHash(12, id); hashInfos[id] = { length, block, xof: xof === 1 }; }
  return hashInfos[id];
}
/** The digest of some bytes as a Buffer. */
const digest = (id, data) => wrap(sys.cryptoHash(5, id, data, hashInfo(id).length));

// ---- arguments

function toBuf(val, encoding) {
  return typeof val === 'string' ? Buffer.from(val, encoding === 'buffer' ? 'utf8' : encoding) : val;
}
function getArrayBufferOrView(buffer, name, encoding) {
  if (isAnyArrayBuffer(buffer)) return buffer;
  if (typeof buffer === 'string') return toBuf(buffer, encoding);
  if (!isView(buffer)) throw new ERR_INVALID_ARG_TYPE(name, ['string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], buffer);
  return buffer;
}
function validateByteSource(val, name) {
  val = toBuf(val);
  if (isBytes(val)) return val;
  throw new ERR_INVALID_ARG_TYPE(name, ['string', 'ArrayBuffer', 'TypedArray', 'DataView', 'Buffer'], val);
}
function getStringOption(options, key) {
  let value;
  if (options && (value = options[key]) != null) validateString(value, `options.${key}`);
  return value;
}
const taBuffer = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array).prototype, 'buffer').get, taOffset = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteOffset').get;
const taLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array).prototype, 'byteLength').get;
const { get: dvBuffer } = Object.getOwnPropertyDescriptor(DataView.prototype, 'buffer'), { get: dvOffset } = Object.getOwnPropertyDescriptor(DataView.prototype, 'byteOffset'), { get: dvLength } = Object.getOwnPropertyDescriptor(DataView.prototype, 'byteLength');
/** A Buffer over the same bytes as a view or ArrayBuffer, whatever properties were put on it; empty when detached. */
const kNoArgs = [];
function bytesOf(v) {
  try {
    if (!isView(v)) return new FastBuffer(v);
    const { apply } = Reflect;
    return isTypedArray(v) ? new FastBuffer(apply(taBuffer, v, kNoArgs), apply(taOffset, v, kNoArgs), apply(taLength, v, kNoArgs)) :
      new FastBuffer(apply(dvBuffer, v, kNoArgs), apply(dvOffset, v, kNoArgs), apply(dvLength, v, kNoArgs));
  } catch { return new FastBuffer(0); }
}
function byteLengthOf(v) {
  if (!isTypedArray(v)) return lengthOf(bytesOf(v));
  const { apply } = Reflect;
  return apply(taLength, v, kNoArgs);
}
const { from: bufferFrom } = Buffer;
/** The bytes of a string, even where Buffer.from was replaced. */
const fromText = (s, encoding = 'utf8') => Reflect.apply(bufferFrom, Buffer, [s, encoding]);
/** A copy of the bytes that nothing else refers to. */
function copyOf(v) { const b = bytesOf(v), out = new FastBuffer(lengthOf(b)); out.set(b); return out; }
const { get: lengthGetter } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array).prototype, 'length');
/** The length of a typed array, even where the accessor was replaced. */
const lengthOf = (b) => Reflect.apply(lengthGetter, b, []);

/**
 * What was made lately out of some bytes, by their SHA-256, so that the bytes themselves, in which there may be a private key too, are not kept. When `most` bytes have gone
 * in, what was not asked for since the last time is forgotten.
 */
class Recent {
  constructor(most) { this.most = most; this.size = 0; this.now = new Map(); this.before = new Map(); }
  /** The result of `make(data)`, which must depend on nothing but the bytes. */
  of(data, make) {
    const n = lengthOf(data);
    if (n > this.most) return make(data);
    const key = digest(4, data).latin1Slice(0, 32);
    let v = this.now.get(key);
    if (v !== undefined) return v;
    v = this.before.get(key) ?? make(data);
    if ((this.size += n) > this.most) { this.before = this.now; this.now = new Map(); this.size = n; }
    this.now.set(key, v);
    return v;
  }
}

// ---- jobs

// What may take long is a generator function: it yields the calls that a thread can do (see internal/pool), and does the rest itself.
// Bytes of the caller that it needs after the first of them must be copies: the program can write to its own meanwhile.

let pool;
const perform = (steps) => (pool ??= require('internal/pool')).perform(steps);
/** The same function for those who want the result at once. */
const atOnce = (compute) => (...args) => perform(compute(...args));

/** Has the steps of `compute` done by the thread pool; `done(job, error, result)` is called from the event loop. */
function runJob(type, compute, done) {
  const job = {};
  (pool ??= require('internal/pool')).requestSteps(type, compute(), (error, result) => done(job, error, result), job, 'crypto');
}

/** Runs what a job of runJob() computes at once, for the functions that end in Sync. */
function runNow(compute) {
  const loop = require('internal/loop');
  if (loop.traceSync) loop.noteSync();
  return perform(compute());
}
/** Below this, hashing takes less time than telling a thread to do it. */
const kHashHere = 16384;
/** The digest of some bytes, within the steps of a computation. */
function* digestSteps(id, data) { return data.length < kHashHere ? digest(id, data) : wrap(yield [sys.cryptoHash, 5, id, data, hashInfo(id).length]); }

const kHandle = Symbol('kHandle');

/** What OpenSSL calls its default security level. */
const getOpenSSLSecLevel = () => 2;

/** Whether a shared secret is 0, 1 or p - 1, which come from keys that hide nothing. The time says no more than that. */
function isGivenAway(z, p) {
  let low = z[z.length - 1] & 254, high = z.length ^ p.length;
  for (let i = 0; i < z.length - 1; i++) { low |= z[i]; high |= z[i] ^ p[i]; }
  return low === 0 || (high | (z[z.length - 1] ^ (p[p.length - 1] - 1))) === 0;
}

module.exports = {
  getOpenSSLSecLevel,
  wrap, isBytes, nativeError, cryptoError, osslError, osslText, jobError, unsupported, legacyDigest, kHashNames, kCanonical, hashId, hashInfo, requireDigest, digest, toBuf, getArrayBufferOrView, validateByteSource, getStringOption,
  bytesOf, byteLengthOf, lengthOf, copyOf, Recent, fromText, runJob, runNow, perform, atOnce, digestSteps, isGivenAway, kHandle, FastBuffer,
};
/** The number in big-endian bytes, of any size. */
module.exports.bigIntArrayToUnsignedBigInt = (input) => { const b = bytesOf(input); return b.length === 0 ? 0n : BigInt(`0x${b.hexSlice()}`); };
// Node has these here too
const lazy = (from, name) => Object.defineProperty(module.exports, name, { __proto__: null, enumerable: true, configurable: true, get() { return require(from)[name]; } });
for (const n of ['kSupportedAlgorithms', 'normalizeAlgorithm', 'validateAlgorithm', 'bigIntArrayToUnsignedInt']) lazy('internal/crypto/webidl', n);
lazy('internal/crypto/webkeys', 'validateKeyOps');
