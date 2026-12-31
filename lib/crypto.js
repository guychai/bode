'use strict';
// node:crypto. The algorithms are in src/crypto_*.blood; lib/internal/crypto/ has the classes.
const { deprecate, pendingDeprecate } = require('internal/util');
const { codes: { ERR_CRYPTO_ENGINE_UNKNOWN, ERR_WORKER_UNSUPPORTED_OPERATION } } = require('internal/errors');
const { validateNumber, validateString } = require('internal/validators');
const { cryptoError, nativeError, isBytes, byteLengthOf, kHashNames } = require('internal/crypto/util');
const { randomBytes, randomFill, randomFillSync, randomInt, randomUUID, randomUUIDv7 } = require('internal/crypto/random');
const { Hash, Hmac, hash } = require('internal/crypto/hash');
const { pbkdf2, pbkdf2Sync, hkdf, hkdfSync, scrypt, scryptSync, argon2, argon2Sync } = require('internal/crypto/kdf');
const { Cipheriv, Decipheriv, getCipherInfo, kCipherNames } = require('internal/crypto/cipher');
const { KeyObject, createSecretKey, createPublicKey, createPrivateKey } = require('internal/crypto/keys');
const { kCurveNames } = require('internal/crypto/curves');
const { Sign, Verify, signOneShot, verifyOneShot, publicEncrypt, publicDecrypt, privateEncrypt, privateDecrypt, diffieHellman } = require('internal/crypto/asym');
const { generateKeyPair, generateKeyPairSync, generateKey, generateKeySync } = require('internal/crypto/keygen');
const { generatePrime, generatePrimeSync, checkPrime, checkPrimeSync } = require('internal/crypto/primes');
const { DiffieHellman, DiffieHellmanGroup, ECDH } = require('internal/crypto/dh');
const { encapsulate, decapsulate } = require('internal/crypto/kem');
const { X509Certificate } = require('internal/crypto/x509');
const { parsePKCS12 } = require('internal/crypto/pkcs12');
const Certificate = require('internal/crypto/certificate');
const { Mac, kMacNames } = require('internal/crypto/mac');

function createHash(algorithm, options) { return new Hash(algorithm, options); }
function createHmac(hmac, key, options) { return new Hmac(hmac, key, options); }
function createMac(algorithm, key, options) { return new Mac(algorithm, key, options); }
function createCipheriv(cipher, key, iv, options) { return new Cipheriv(cipher, key, iv, options); }
function createDecipheriv(cipher, key, iv, options) { return new Decipheriv(cipher, key, iv, options); }
function createSign(algorithm, options) { return new Sign(algorithm, options); }
function createVerify(algorithm, options) { return new Verify(algorithm, options); }
function createDiffieHellman(sizeOrKey, keyEncoding, generator, generatorEncoding) { return new DiffieHellman(sizeOrKey, keyEncoding, generator, generatorEncoding); }
function createDiffieHellmanGroup(name) { return new DiffieHellmanGroup(name); }
function createECDH(curve) { return new ECDH(curve); }
// Node makes these with another function, which leaves them without a name
const [getCiphers, getMacs, getCurves, getHashes] = [() => [...kCipherNames], () => [...kMacNames], () => [...kCurveNames], () => kHashNames.map(([name]) => name)];

const wrongBuffer = (name) => nativeError(TypeError, 'ERR_INVALID_ARG_TYPE', `The "${name}" argument must be an instance of ArrayBuffer, Buffer, TypedArray, or DataView.`);
const timingSafeEqual = [function() {
  const buf1 = arguments[0], buf2 = arguments[1];
  if (!isBytes(buf1)) throw wrongBuffer('buf1');
  if (!isBytes(buf2)) throw wrongBuffer('buf2');
  if (byteLengthOf(buf1) !== byteLengthOf(buf2)) throw cryptoError('TIMING_SAFE_EQUAL_LENGTH');
  return sys.cryptoEqual(buf1, buf2);
}][0];

function setEngine(id, flags) {
  validateString(id, 'id');
  if (flags) validateNumber(flags, 'flags');
  // there are no engines to load
  throw new ERR_CRYPTO_ENGINE_UNKNOWN(id);
}
// This is no validated module and never will be one, so FIPS mode cannot be turned on.
function getFips() { return 0; }
function setFips(val) {
  if (!require('worker_threads').isMainThread) throw new ERR_WORKER_UNSUPPORTED_OPERATION('Calling crypto.setFips()');
  if (val) throw new Error('FIPS mode is not available: this is not a validated cryptographic module');
}
function secureHeapUsed() {
  const { getOptionValue } = require('internal/options'), total = Number(getOptionValue('--secure-heap') ?? 0), min = Number(getOptionValue('--secure-heap-min') ?? 2);
  const used = total >= 2 ? sys.secureHeap() : 0;
  return { total, used, utilization: used / total, min };
}
const lazyWebCrypto = () => require('internal/crypto/webcrypto').crypto;
function getRandomValues(array) { return lazyWebCrypto().getRandomValues(array); }

module.exports = {
  argon2, argon2Sync, checkPrime, checkPrimeSync, createCipheriv, createDecipheriv, createDiffieHellman, createDiffieHellmanGroup, createECDH, createHash, createHmac, createMac,
  createPrivateKey, createPublicKey, createSecretKey, createSign, createVerify, diffieHellman, generatePrime, generatePrimeSync, getCiphers, getCipherInfo, getCurves,
  getDiffieHellman: createDiffieHellmanGroup, getHashes, getMacs, hkdf, hkdfSync, parsePKCS12, pbkdf2, pbkdf2Sync, generateKeyPair, generateKeyPairSync, generateKey, generateKeySync,
  privateDecrypt, privateEncrypt, publicDecrypt, publicEncrypt, randomBytes, randomFill, randomFillSync, randomInt, randomUUID, randomUUIDv7, scrypt, scryptSync, sign: signOneShot, setEngine,
  timingSafeEqual, getFips, setFips, verify: verifyOneShot, hash, encapsulate, decapsulate,
  Certificate, Cipheriv, Decipheriv, DiffieHellman, DiffieHellmanGroup, ECDH,
  Hash: deprecate(Hash, 'crypto.Hash constructor is deprecated.', 'DEP0179'),
  Hmac: deprecate(Hmac, 'crypto.Hmac constructor is deprecated.', 'DEP0181'),
  KeyObject, Sign, Verify, X509Certificate, secureHeapUsed,
};

function randomBytesAlias(key) {
  const define = (self, enumerable, value) => Object.defineProperty(self, key, { __proto__: null, enumerable, configurable: true, writable: true, value });
  return {
    enumerable: false, configurable: true,
    get() { const f = pendingDeprecate(randomBytes, `crypto.${key} is deprecated.`, 'DEP0115'); define(this, false, f); return f; },
    set(value) { define(this, true, value); },
  };
}
Object.defineProperties(module.exports, {
  fips: {
    __proto__: null,
    get: deprecate(getFips, 'The crypto.fips is deprecated. Please use crypto.getFips()', 'DEP0093'), set: deprecate(setFips, 'The crypto.fips is deprecated. Please use crypto.setFips()', 'DEP0093'),
  },
  constants: { __proto__: null, enumerable: true, value: require('internal/crypto/constants') },
  webcrypto: { __proto__: null, enumerable: true, get() { return lazyWebCrypto(); } },
  subtle: { __proto__: null, enumerable: true, get() { return lazyWebCrypto().subtle; } },
  getRandomValues: { __proto__: null, enumerable: true, get: () => getRandomValues },
  prng: randomBytesAlias('prng'), pseudoRandomBytes: randomBytesAlias('pseudoRandomBytes'), rng: randomBytesAlias('rng'),
});
