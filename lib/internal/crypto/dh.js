'use strict';
// The classes DiffieHellman, DiffieHellmanGroup and ECDH.
const { codes: { ERR_CRYPTO_ECDH_INVALID_FORMAT, ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY, ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { validateInt32, validateString } = require('internal/validators');
const { deprecate } = require('internal/util');
const { isUint8Array } = require('util/types');
const { wrap, nativeError, cryptoError, osslError, bytesOf, copyOf, isBytes, toBuf, getArrayBufferOrView, atOnce, isGivenAway, kHandle } = require('internal/crypto/util');
const { makePrimeSteps, isPrime, toBigInt, fromBigInt } = require('internal/crypto/primes');
const { readPoint, bitLength, kMostBits, fit, trim } = require('internal/crypto/keydata');
const { findCurve } = require('internal/crypto/curves');

const invalidState = (message) => nativeError(Error, 'ERR_CRYPTO_INVALID_STATE', message);
const tooSmall = () => osslError('DH', 126, 'modulus too small');

// ---- the groups of RFC 2409 and RFC 3526, whose primes are 2^n - 2^(n-64) - 1 + 2^64 * (floor(2^(n-130) * pi) + c)

const kGroups = { __proto__: null, modp1: [768, 149686], modp2: [1024, 129093], modp5: [1536, 741804], modp14: [2048, 124476], modp15: [3072, 1690314], modp16: [4096, 240904], modp17: [6144, 929484], modp18: [8192, 4743158] };
/** How many bits private keys have in the large groups; elsewhere they are as long as the prime. */
const kPrivateBits = { __proto__: null, 1536: 200, 2048: 225, 3072: 275, 4096: 325, 6144: 375, 8192: 400 };
/** pi * 2^bits, by Machin's formula. */
function piTimes(bits) {
  const one = 1n << BigInt(bits + 32);
  const arctan = (x) => { let sum = 0n, term = one / x, n = 1n; for (const xx = x * x; term !== 0n; n += 2n) { sum += n % 4n === 1n ? term / n : -(term / n); term /= xx; } return sum; };
  return (4n * (4n * arctan(5n) - arctan(239n))) >> 32n;
}
const primes = { __proto__: null };
function groupPrime(name) {
  name = name.toLowerCase();
  if (kGroups[name] === undefined) throw cryptoError('UNKNOWN_DH_GROUP');
  if (primes[name] === undefined) {
    const [n, c] = kGroups[name], N = BigInt(n);
    primes[name] = fromBigInt((1n << N) - (1n << (N - 64n)) - 1n + ((piTimes(n - 130) + BigInt(c)) << 64n));
  }
  return primes[name];
}
const isGroupPrime = (p) => Object.keys(kGroups).some((k) => kGroups[k][0] === p.length * 8 && groupPrime(k).equals(p));
/** p and g for a new prime of that many bits. The remainders make g generate the large subgroup. */
function* paramSteps(bits, g) {
  const [add, rem] = g === 2 ? [24, 23] : g === 5 ? [60, 59] : [12, 11];
  return Buffer.from(yield* makePrimeSteps(bits, true, Buffer.from([add]), Buffer.from([rem])));
}
function randomPrivate(p) {
  const bits = bitLength(p), most = isGroupPrime(p) ? kPrivateBits[bits] : undefined;
  let bound;
  if (most === undefined) { bound = Buffer.from(p); bound[bound.length - 1] -= 1; } else bound = fromBigInt(1n << BigInt(most));
  return trim(wrap(sys.cryptoBn(3, bound)));
}
function* publicSteps(p, g, x) { return trim(wrap(yield [sys.cryptoBn, 0, g, x, p])); }
const makeParams = atOnce(paramSteps), publicOf = atOnce(publicSteps);
/** What DH_check() has against parameters. */
function checkParams(p, g) {
  if (isGroupPrime(p) && g.length === 1 && g[0] === 2) return 0;
  let r = 0;
  const bits = bitLength(p), P = toBigInt(p), G = toBigInt(g);
  if (bits < 512) r |= 128;
  if (bits > kMostBits) r |= 256;
  if (bits > 32768) return r;
  if (G <= 1n || G >= P - 1n) r |= 8;
  if ((P & 1n) === 0n) r |= 1;
  if (!isPrime(p)) r |= 1;
  else if (!isPrime(fromBigInt(P >> 1n))) r |= 2;
  return r;
}

let secure; // the least part of --secure-heap, 0 without that option
require('internal/moment').holds({ forget() { secure = undefined; } });
function startSecureHeap() {
  const { getOptionValue } = require('internal/options'), size = Number(getOptionValue('--secure-heap') ?? 0);
  if (!(size >= 2)) return 0;
  const state = sys.secureHeap(0, size);
  if (state === 0) throw cryptoError('OPERATION_FAILED', `The memory of --secure-heap=${size} cannot be had`);
  if (state === 2) process.emitWarning('The memory of --secure-heap could not be locked, it can be written to swap or core dumps');
  return Math.max(Number(getOptionValue('--secure-heap-min') ?? 2), 2);
}
/** A copy of a private key, in the memory of --secure-heap if there is one; never elsewhere when that is full. */
function secret(bytes) {
  secure ??= startSecureHeap();
  if (secure === 0) return copyOf(bytes);
  const memory = sys.secureHeap(bytes.length, secure);
  if (memory === undefined) throw cryptoError('OPERATION_FAILED', 'The memory of --secure-heap is full');
  const copy = Buffer.from(memory);
  copy.set(bytes);
  return copy;
}
/** The same for bytes that nobody else has: they are zeroed when they are copied. */
function hide(bytes) {
  if ((secure ??= startSecureHeap()) === 0) return bytes;
  const copy = secret(bytes);
  bytes.fill(0);
  return copy;
}
/** A copy of the number in a key; in the memory of the number before it when that is as long. */
function put(old, key, to) {
  // no view is made of a key that is one already: callers set keys in long loops
  const b = isUint8Array(key) && key.length === old?.length && key[0] !== 0 ? key : trim(bytesOf(key));
  if (b.length === 0) return Buffer.alloc(1);
  if (old?.length !== b.length) return to(b);
  old.set(b);
  return old;
}
const isZero = (b) => b.length === 1 && b[0] === 0;
class DhState {
  #priv; // private, so that nobody's log shows it
  constructor(p, g, named = false) { this.p = p; this.g = g; this.named = named; this.verifyError = named ? 0 : checkParams(p, g); }
  generateKeys() {
    // (OpenSSL's arithmetic is for odd numbers)
    if ((this.#priv === undefined && (bitLength(this.p) < 512 || bitLength(this.p) > kMostBits)) || bitLength(this.p) < 2 || this.p[this.p.length - 1] % 2 === 0) throw cryptoError('OPERATION_FAILED', 'Key generation failed');
    if (this.#priv === undefined) { this.#priv = hide(randomPrivate(this.p)); this.fits = false; }
    // a private key that was set may come without its public one, or with that of the last
    if (!this.fits) { this.pub = publicOf(this.p, this.g, this.#priv); this.fits = true; }
    return Buffer.from(this.pub);
  }
  computeSecret(key) {
    const y = toBigInt(bytesOf(key)), p = toBigInt(this.p);
    if (y <= 1n) throw cryptoError('INVALID_KEYLEN', 'Supplied key is too small');
    if (y >= p - 1n) throw cryptoError('INVALID_KEYLEN', 'Supplied key is too large');
    if (this.#priv === undefined || bitLength(this.p) < 512 || bitLength(this.p) > kMostBits || this.p[this.p.length - 1] % 2 === 0) throw cryptoError('OPERATION_FAILED', 'Failed to compute shared secret');
    const z = wrap(sys.cryptoBn(0, fromBigInt(y), this.#priv, this.p));
    if (isGivenAway(z, this.p)) throw cryptoError('OPERATION_FAILED', 'Failed to compute shared secret');
    return z;
  }
  getPublicKey() { if (this.pub === undefined || isZero(this.pub)) throw invalidState('No public key - did you forget to generate one?'); return Buffer.from(this.pub); }
  getPrivateKey() { if (this.#priv === undefined || isZero(this.#priv)) throw invalidState('No private key - did you forget to generate one?'); return Buffer.from(this.#priv); }
  setPublicKey(key) { this.pub = put(this.pub, key, copyOf); this.fits = false; }
  setPrivateKey(key) { this.#priv = put(this.#priv, key, secret); this.fits = false; }
}

const kKeyTypes = ['number', 'string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'];
const showVerifyError = (self) => Object.defineProperty(self, 'verifyError', { __proto__: null, enumerable: true, value: self[kHandle].verifyError, writable: false });
function DiffieHellman(sizeOrKey, keyEncoding, generator, genEncoding) {
  if (!(this instanceof DiffieHellman)) return new DiffieHellman(sizeOrKey, keyEncoding, generator, genEncoding);
  if (typeof sizeOrKey !== 'number' && typeof sizeOrKey !== 'string' && !isBytes(sizeOrKey)) throw new ERR_INVALID_ARG_TYPE('sizeOrKey', kKeyTypes, sizeOrKey);
  if (typeof sizeOrKey === 'number') validateInt32(sizeOrKey, 'sizeOrKey');
  if (keyEncoding && !Buffer.isEncoding(keyEncoding) && keyEncoding !== 'buffer') { genEncoding = generator; generator = keyEncoding; keyEncoding = false; }
  if (typeof sizeOrKey !== 'number') sizeOrKey = toBuf(sizeOrKey, keyEncoding);
  if (!generator) generator = 2;
  else if (typeof generator === 'number') validateInt32(generator, 'generator');
  else if (typeof generator === 'string') generator = toBuf(generator, genEncoding);
  else if (!isBytes(generator)) throw new ERR_INVALID_ARG_TYPE('generator', kKeyTypes, generator);
  const badGenerator = () => osslError('DH', 101, 'bad generator');
  if (typeof sizeOrKey === 'number') {
    if (sizeOrKey < 2) throw tooSmall();
    if (typeof generator !== 'number') throw nativeError(TypeError, 'ERR_INVALID_ARG_TYPE', 'Second argument must be an int32');
    if (generator < 2) throw badGenerator();
    if (sizeOrKey < 512 || sizeOrKey > 10000) throw nativeError(TypeError, 'ERR_INVALID_ARG_VALUE', 'Invalid DH parameters');
    this[kHandle] = new DhState(makeParams(sizeOrKey, generator), fromBigInt(BigInt(generator)));
  } else {
    if (typeof generator === 'number') { if (generator < 2) throw badGenerator(); generator = fromBigInt(BigInt(generator)); }
    const g = copyOf(trim(bytesOf(generator))), p = copyOf(trim(bytesOf(sizeOrKey)));
    if (toBigInt(g) < 2n) throw badGenerator();
    if (bitLength(p) >= 512 && toBigInt(g) >= toBigInt(p)) throw badGenerator();
    this[kHandle] = new DhState(p, g);
  }
  showVerifyError(this);
}
function DiffieHellmanGroup(name) {
  if (!(this instanceof DiffieHellmanGroup)) return new DiffieHellmanGroup(name);
  if (typeof name !== 'string') throw nativeError(TypeError, 'ERR_INVALID_ARG_TYPE', 'Group name must be a string');
  this[kHandle] = new DhState(groupPrime(name), Buffer.from([2]), true);
  showVerifyError(this);
}
const encode = (buffer, encoding) => (encoding && encoding !== 'buffer' ? buffer.toString(encoding) : buffer);
const methods = {
  generateKeys: function dhGenerateKeys(encoding) { return encode(this[kHandle].generateKeys(), encoding); },
  computeSecret: function dhComputeSecret(key, inEnc, outEnc) { key = getArrayBufferOrView(key, 'key', inEnc); return encode(this[kHandle].computeSecret(key), outEnc); },
  getPrime: function dhGetPrime(encoding) { return encode(Buffer.from(this[kHandle].p), encoding); },
  getGenerator: function dhGetGenerator(encoding) { return encode(Buffer.from(this[kHandle].g), encoding); },
  getPublicKey: function dhGetPublicKey(encoding) { return encode(this[kHandle].getPublicKey(), encoding); },
  getPrivateKey: function dhGetPrivateKey(encoding) { return encode(this[kHandle].getPrivateKey(), encoding); },
};
Object.assign(DiffieHellmanGroup.prototype, methods);
Object.assign(DiffieHellman.prototype, methods);
DiffieHellman.prototype.setPublicKey = function setPublicKey(key, encoding) { this[kHandle].setPublicKey(getArrayBufferOrView(key, 'key', encoding)); return this; };
DiffieHellman.prototype.setPrivateKey = function setPrivateKey(key, encoding) { this[kHandle].setPrivateKey(getArrayBufferOrView(key, 'key', encoding)); return this; };

// ---- ECDH

/** Curves by the names of OpenSSL only. */
function curveNamed(name) { const c = findCurve(name); if (c === undefined || c.name !== name) throw cryptoError('INVALID_CURVE'); return c; }
/** The point at infinity has no x and y, and one byte of zero is all of it. It can be converted, but no secret comes of it. */
const isInfinity = (b) => b.length === 1 && b[0] === 0;
/** A point as bytes: 4 x y, 2 or 3 and x, or 6 or 7 and x y. */
function writePoint(curve, xy, format) {
  if (xy.length === 0) return Buffer.alloc(1);
  if (format === 'uncompressed') return Buffer.concat([Buffer.from([4]), xy]);
  const n = xy.length / 2, odd = curve.isOdd(xy) ? 1 : 0;
  if (format === 'compressed') return Buffer.concat([Buffer.from([2 + odd]), xy.subarray(0, n)]);
  return Buffer.concat([Buffer.from([6 + odd]), xy]);
}
function getFormat(format) {
  if (!format) return 'uncompressed';
  if (format !== 'compressed' && format !== 'hybrid' && format !== 'uncompressed') throw new ERR_CRYPTO_ECDH_INVALID_FORMAT(format);
  return format;
}
function pointOf(curve, key) { const b = bytesOf(key), xy = isInfinity(b) ? Buffer.alloc(0) : readPoint(curve, b); if (xy === undefined) throw cryptoError('OPERATION_FAILED', 'Failed to convert Buffer to EC_POINT'); return xy; }
class EcdhState {
  #priv;
  constructor(name) { this.curve = curveNamed(name); }
  generateKeys() { this.#priv = hide(wrap(this.curve.run(0))); this.xy = wrap(this.curve.run(1, this.#priv)); this.made = true; }
  computeSecret(key) {
    const { curve } = this, priv = this.#priv;
    // with a public key of its own that does not fit, Node does not go on either
    const paired = priv === undefined || Boolean(this.xy?.equals(wrap(curve.run(1, priv))));
    // OpenSSL has another exchange for SM2, and only keys that it has made itself get as far as to be refused for that
    const sm2 = curve.name === 'SM2';
    if (!paired || (sm2 && !this.made)) throw cryptoError('INVALID_KEYPAIR');
    const b = bytesOf(key), xy = isInfinity(b) ? null : readPoint(curve, b);
    if (xy === undefined) throw new ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY();
    // -1 for a point outside of the group of the base point
    const r = sm2 || priv === undefined || xy === null ? -1 : curve.run(2, priv, xy);
    if (typeof r === 'number') throw cryptoError('OPERATION_FAILED', 'Failed to compute ECDH key');
    return wrap(r);
  }
  getPublicKey(format) { if (this.xy === undefined) throw cryptoError('OPERATION_FAILED', 'Failed to get ECDH public key'); return writePoint(this.curve, this.xy, format); }
  getPrivateKey() { if (this.#priv === undefined) throw cryptoError('OPERATION_FAILED', 'Failed to get ECDH private key'); return Buffer.from(trim(this.#priv)); }
  setPrivateKey(key) {
    const b = trim(bytesOf(key)), { curve } = this, { qsize } = curve, d = b.length > qsize ? undefined : secret(fit(b, qsize));
    if (d === undefined || curve.run(7, d) !== true) throw cryptoError('INVALID_KEYTYPE', 'Private key is not valid for specified curve.');
    this.#priv = d;
    this.made = false;
    this.xy = wrap(curve.run(1, d));
  }
  setPublicKey(key) { this.xy = pointOf(this.curve, key); }
}
function ECDH(curve) {
  if (!(this instanceof ECDH)) return new ECDH(curve);
  validateString(curve, 'curve');
  this[kHandle] = new EcdhState(curve);
}
ECDH.prototype.computeSecret = methods.computeSecret;
ECDH.prototype.setPrivateKey = DiffieHellman.prototype.setPrivateKey;
ECDH.prototype.setPublicKey = deprecate(DiffieHellman.prototype.setPublicKey, 'ecdh.setPublicKey() is deprecated.', 'DEP0031');
ECDH.prototype.getPrivateKey = methods.getPrivateKey;
ECDH.prototype.generateKeys = function generateKeys(encoding, format) { this[kHandle].generateKeys(); return this.getPublicKey(encoding, format); };
ECDH.prototype.getPublicKey = function getPublicKey(encoding, format) { const f = getFormat(format); return encode(this[kHandle].getPublicKey(f), encoding); };
ECDH.convertKey = function convertKey(key, curve, inEnc, outEnc, format) {
  validateString(curve, 'curve');
  key = getArrayBufferOrView(key, 'key', inEnc);
  const f = getFormat(format);
  if (bytesOf(key).length === 0) return '';
  const c = curveNamed(curve);
  return encode(writePoint(c, pointOf(c, key), f), outEnc);
};
module.exports = { DiffieHellman, DiffieHellmanGroup, ECDH, groupPrime, paramSteps, randomPrivate, publicSteps, tooSmall };
