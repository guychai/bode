'use strict';
// generateKeyPair and generateKey.
const { codes: { ERR_INCOMPATIBLE_OPTION_PAIR, ERR_INVALID_ARG_VALUE, ERR_MISSING_OPTION } } = require('internal/errors');
const { validateBuffer, validateFunction, validateInt32, validateInteger, validateObject, validateOneOf, validateString, validateUint32 } = require('internal/validators');
const { kEmptyObject, customPromisifyArgs } = require('internal/util');
const { wrap, cryptoError, osslError, bytesOf, copyOf, hashId, hashInfo, runJob, runNow } = require('internal/crypto/util');
const { KeyData, secretKey, rawPrivateKey, random, trim, fit, bitLength, kMostBits, kRaw } = require('internal/crypto/keydata');
const { parsePublicKeyEncoding, parsePrivateKeyEncoding, writeKey, keyObject } = require('internal/crypto/keys');
const { groupPrime, paramSteps, randomPrivate, publicSteps, tooSmall } = require('internal/crypto/dh');
const { fromBigInt } = require('internal/crypto/primes');
const { fillSteps } = require('internal/crypto/random');
const { findCurve } = require('internal/crypto/curves');
const { findCipher } = require('internal/crypto/cipher');

// ---- making keys

function* generateRsa(kind, bits, e, pss = undefined) {
  if (bits < 512) throw osslError('PROV', 171, 'key size too small');
  if (bits > 0x7fffffff) throw osslError('RSA', 120, 'key size too small');
  if (bits > 0x3fffffc0) throw osslError('BN', 114, 'bignum too long');
  if (e === 0) throw new Error('Key generation job failed');
  if (e < 3 || e % 2 === 0) throw osslError('RSA', 178, 'pub exponent out of range');
  const r = yield [sys.cryptoRsa, 2, bits, e];
  if (typeof r === 'number') throw cryptoError('OPERATION_FAILED');
  const all = wrap(r), nb = Math.ceil(bits / 8), half = (bits / 2 + 8) >> 3, parts = { n: undefined, e: undefined };
  let at = 0;
  const take = (n) => { at += n; return copyOf(trim(all.subarray(at - n, at))); };
  parts.n = take(nb); parts.e = trim(fromBigInt(BigInt(e))); parts.d = take(nb);
  for (const k of ['p', 'q', 'dp', 'dq', 'qi']) parts[k] = take(half);
  all.fill(0);
  return new KeyData('private', kind, kind === 'rsa-pss' ? { ...parts, pss } : parts);
}
function* generateDsa(bits, qbits) {
  // without a choice, what OpenSSL takes by default
  if (qbits === -1) qbits = 224;
  if (bits < 512 || (qbits !== 160 && qbits !== 224 && qbits !== 256)) throw osslError('EVP', 233, 'provider keymgmt failure');
  if (bits < 1024 || bits > 10000) throw osslError('DSA', 114, 'bad ffc parameters');
  const all = wrap(yield [sys.cryptoRsa, 11, bits, qbits]), n = Math.ceil(bits / 8), p = copyOf(all.subarray(0, n)), q = copyOf(all.subarray(n, all.length - n)), g = trim(copyOf(all.subarray(all.length - n)));
  const x = trim(wrap(sys.cryptoBn(3, q)));
  return new KeyData('private', 'dsa', { p, q, g, x, y: yield* publicSteps(p, g, x) });
}
function* generateDh(p, g) { if (bitLength(p) > kMostBits) throw osslError('DH', 103, 'modulus too large'); const x = randomPrivate(p); return new KeyData('private', 'dh', { p, g, x, y: yield* publicSteps(p, g, x) }); }
function* generateEc(name, explicit = false) {
  const curve = findCurve(name), d = copyOf(fit(trim(wrap(yield curve.call(0))), curve.qsize)), xy = wrap(yield curve.call(1, d));
  return new KeyData('private', 'ec', { curve: curve.name, xy, d, compressed: false, explicit });
}
function* generateRaw(kind) { return kRaw[kind].generate ? yield* kRaw[kind].generate(kind) : kRaw[kind].seed ? kRaw[kind].fromSeed(kind, random(kRaw[kind].seed)) : rawPrivateKey(kind, random(kRaw[kind].priv)); }

// ---- options

function encodings(type, options = kEmptyObject) {
  const pick = (name, parse) => {
    const enc = options[name];
    if (enc == null) return kEmptyObject;
    if (typeof enc !== 'object') throw new ERR_INVALID_ARG_VALUE(`options.${name}`, enc);
    return parse(enc, type, `options.${name}`);
  };
  return [pick('publicKeyEncoding', parsePublicKeyEncoding), pick('privateKeyEncoding', parsePrivateKeyEncoding)];
}
/** Checks options and gives the function that makes the key. */
function planPair(type, options) {
  switch (type) {
    case 'rsa': case 'rsa-pss': {
      validateObject(options, 'options');
      const { modulusLength } = options;
      validateUint32(modulusLength, 'options.modulusLength');
      let { publicExponent } = options;
      if (publicExponent == null) publicExponent = 0x10001; else validateUint32(publicExponent, 'options.publicExponent');
      if (type === 'rsa') return () => generateRsa(type, modulusLength, publicExponent);
      const { hashAlgorithm, mgf1HashAlgorithm, saltLength } = options;
      if (saltLength !== undefined) validateInt32(saltLength, 'options.saltLength', 0);
      if (hashAlgorithm !== undefined) validateString(hashAlgorithm, 'options.hashAlgorithm');
      if (mgf1HashAlgorithm !== undefined) validateString(mgf1HashAlgorithm, 'options.mgf1HashAlgorithm');
      for (const k of ['hash', 'mgf1Hash']) if (options[k] !== undefined) throw new ERR_INVALID_ARG_VALUE(`options.${k}`, options[k], 'is no longer supported');
      const pick = (name, what) => { if (name === undefined) return undefined; const id = hashId(name); if (id <= 0) throw cryptoError('INVALID_DIGEST', `Invalid ${what}: ${name}`); return id; };
      const hash = pick(hashAlgorithm, 'digest'), mgf = pick(mgf1HashAlgorithm, 'MGF1 digest');
      const pss = hash === undefined && mgf === undefined && saltLength === undefined ? undefined :
        { hash: hash ?? 2, mgf: mgf ?? hash ?? 2, salt: saltLength ?? hashInfo(hash ?? 2).length };
      return () => generateRsa(type, modulusLength, publicExponent, pss);
    }
    case 'dsa': {
      validateObject(options, 'options');
      const { modulusLength } = options;
      validateUint32(modulusLength, 'options.modulusLength');
      let { divisorLength } = options;
      if (divisorLength == null) divisorLength = -1; else validateInt32(divisorLength, 'options.divisorLength', 0);
      return () => generateDsa(modulusLength, divisorLength);
    }
    case 'ec': {
      validateObject(options, 'options');
      const { namedCurve, paramEncoding } = options;
      validateString(namedCurve, 'options.namedCurve');
      if (paramEncoding != null && paramEncoding !== 'named' && paramEncoding !== 'explicit') throw new ERR_INVALID_ARG_VALUE('options.paramEncoding', paramEncoding);
      const curve = findCurve(namedCurve) ?? findCurve(namedCurve.toLowerCase());
      if (curve === undefined) throw cryptoError('INVALID_CURVE');
      return () => generateEc(curve.name, paramEncoding === 'explicit');
    }
    case 'dh': {
      validateObject(options, 'options');
      const { group, prime, primeLength } = options;
      let { generator } = options;
      if (group != null) {
        for (const [k, v] of [['prime', prime], ['primeLength', primeLength], ['generator', generator]]) if (v != null) throw new ERR_INCOMPATIBLE_OPTION_PAIR('group', k);
        validateString(group, 'options.group');
        const p = groupPrime(group);
        return () => generateDh(Buffer.from(p), Buffer.from([2]));
      }
      if (prime != null) {
        if (primeLength != null) throw new ERR_INCOMPATIBLE_OPTION_PAIR('prime', 'primeLength');
        validateBuffer(prime, 'options.prime');
      } else if (primeLength != null) validateInt32(primeLength, 'options.primeLength', 0);
      else throw new ERR_MISSING_OPTION('At least one of the group, prime, or primeLength options');
      if (generator != null) validateInt32(generator, 'options.generator', 0); else generator = 2;
      return function* () {
        const p = prime == null ? undefined : copyOf(trim(bytesOf(prime)));
        if (p === undefined ? primeLength < 512 : p.length < 64) throw tooSmall();
        if (generator < 2) throw osslError('DH', 101, 'bad generator');
        return yield* generateDh(p ?? (yield* paramSteps(primeLength, generator)), trim(fromBigInt(BigInt(generator))));
      };
    }
    default:
      if (kRaw[type] === undefined) throw new ERR_INVALID_ARG_VALUE('type', type, 'must be a supported key type');
      return () => generateRaw(type);
  }
}
function pairJob(type, options) {
  validateString(type, 'type');
  if (options !== undefined) validateObject(options, 'options');
  const [forPublic, forPrivate] = encodings(type, options), make = planPair(type, options);
  if (forPrivate.cipher != null && findCipher(forPrivate.cipher) === undefined) throw cryptoError('UNKNOWN_CIPHER');
  return function* () { const key = yield* make(); return { publicKey: writeKey(key.public, forPublic), privateKey: writeKey(key, forPrivate) }; };
}
function generateKeyPair(type, options, callback) {
  if (typeof options === 'function') { callback = options; options = undefined; }
  validateFunction(callback, 'callback');
  runJob('KEYPAIRGENREQUEST', pairJob(type, options), (job, error, pair) => Reflect.apply(callback, job, error ? [error] : [null, pair.publicKey, pair.privateKey]));
}
Object.defineProperty(generateKeyPair, customPromisifyArgs, { __proto__: null, value: ['publicKey', 'privateKey'], enumerable: false });
const generateKeyPairSync = function generateKeyPairSync(type, options) { return runNow(pairJob(type, options)); };

function secretJob(type, options) {
  validateString(type, 'type');
  validateObject(options, 'options');
  const { length } = options;
  if (type === 'hmac') validateInteger(length, 'options.length', 8, 2 ** 31 - 1);
  else if (type === 'aes') validateOneOf(length, 'options.length', [128, 192, 256]);
  else throw new ERR_INVALID_ARG_VALUE('type', type, 'must be a supported key type');
  return function* () { const b = Buffer.alloc(Math.floor(length / 8)); yield* fillSteps(b, 0, b.length); return keyObject(secretKey(b)); };
}
function generateKey(type, options, callback) {
  if (typeof options === 'function') { callback = options; options = undefined; }
  validateFunction(callback, 'callback');
  runJob('KEYGENREQUEST', secretJob(type, options), (job, error, key) => Reflect.apply(callback, job, error ? [error] : [null, key]));
}
function generateKeySync(type, options) { return runNow(secretJob(type, options)); }
module.exports = { generateKeyPair, generateKeyPairSync, generateKey, generateKeySync, generateRsa, generateEc, generateRaw };
