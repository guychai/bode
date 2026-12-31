'use strict';
// PBKDF2, HKDF, scrypt and Argon2.
const { codes: { ERR_INCOMPATIBLE_OPTION_PAIR, ERR_INVALID_ARG_TYPE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateFunction, validateInt32, validateInteger, validateObject, validateOneOf, validateString, validateUint32 } = require('internal/validators');
let { kMaxLength } = require('buffer');
// (the library's image has loaded this before the program could change it)
module.refresh = () => { ({ kMaxLength } = require('buffer')); };
const { isAnyArrayBuffer } = require('util/types');
const { wrap, cryptoError, osslError, osslText, jobError, unsupported, hashId, requireDigest, hashInfo, toBuf, isBytes, byteLengthOf, getArrayBufferOrView, validateByteSource, runJob, runNow } = require('internal/crypto/util');

/** Runs `compute` for a callback, which gets (null, result). */
function deliver(type, compute, callback) {
  runJob(type, compute, (job, error, result) => Reflect.apply(callback, job, error ? [error] : [null, result]));
}

/** A digest's number; those of the legacy provider (-1) only fail when they are used. */
const kdfDigest = (name) => (hashId(name) === -1 ? -1 : requireDigest(name));
/** What OpenSSL refuses to derive with. */
function kdfFailure(message, id, length) {
  if (id === -1) return jobError(message, unsupported());
  if (length === 0) return jobError(message);
  if (hashInfo(id).xof) return jobError(message, osslError('PROV', 183, 'xof digests not allowed'));
}
const noMemory = () => osslError('CRYPTO', 0xC0100, 'malloc failure');
function checkPbkdf2(password, salt, iterations, keylen, digest) {
  validateString(digest, 'digest');
  password = getArrayBufferOrView(password, 'password');
  salt = getArrayBufferOrView(salt, 'salt');
  validateInt32(iterations, 'iterations', 1);
  validateInt32(keylen, 'keylen', 0);
  const id = kdfDigest(digest);
  return function* () {
    const failed = kdfFailure('PBKDF2 derivation failed', id, keylen);
    if (failed) throw failed;
    return wrap(yield [sys.cryptoDerive, 0, id, password, salt, iterations, keylen]);
  };
}
function pbkdf2(password, salt, iterations, keylen, digest, callback) {
  if (typeof digest === 'function') { callback = digest; digest = undefined; }
  let compute, late;
  // an unknown digest is reported after a missing callback
  try { compute = checkPbkdf2(password, salt, iterations, keylen, digest); } catch (e) { if (e.code !== 'ERR_CRYPTO_INVALID_DIGEST') throw e; late = e; }
  validateFunction(callback, 'callback');
  if (late) throw late;
  deliver('PBKDF2REQUEST', compute, callback);
}
function pbkdf2Sync(password, salt, iterations, keylen, digest) { return runNow(checkPbkdf2(password, salt, iterations, keylen, digest)); }

function hkdfKey(key) {
  const { isKeyObject, prepareSecretKey } = require('internal/crypto/keys');
  if (isKeyObject(key)) return prepareSecretKey(key);
  if (isAnyArrayBuffer(key)) return key;
  key = toBuf(key);
  if (!isBytes(key)) throw new ERR_INVALID_ARG_TYPE('ikm', ['string', 'SecretKeyObject', 'ArrayBuffer', 'TypedArray', 'DataView', 'Buffer'], key);
  return key;
}
function checkHkdf(hash, key, salt, info, length) {
  validateString(hash, 'digest');
  key = hkdfKey(key);
  salt = validateByteSource(salt, 'salt');
  info = validateByteSource(info, 'info');
  validateInteger(length, 'length', 0, kMaxLength);
  if (byteLengthOf(info) > 1024) throw new ERR_OUT_OF_RANGE('info', 'must not contain more than 1024 bytes', byteLengthOf(info));
  return () => {
    const id = kdfDigest(hash);
    if (id > 0 && (hashInfo(id).xof ? length > 0 : length > 255 * hashInfo(id).length)) throw cryptoError('INVALID_KEYLEN');
    return function* () {
      const failed = kdfFailure('HKDF derivation failed', id, length);
      if (failed) throw failed;
      return yield [sys.cryptoDerive, 1, id, key, salt, info, length];
    };
  };
}
function hkdf(hash, key, salt, info, length, callback) {
  const compute = checkHkdf(hash, key, salt, info, length);
  validateFunction(callback, 'callback');
  // an unknown digest or an impossible length is thrown, what goes wrong later is the callback's
  deliver('DERIVEBITSREQUEST', compute(), callback);
}
function hkdfSync(hash, key, salt, info, length) { return runNow(checkHkdf(hash, key, salt, info, length)()); }

const kScryptDefaults = { N: 16384, r: 8, p: 1, maxmem: 32 << 20 };
function checkScrypt(password, salt, keylen, options) {
  password = getArrayBufferOrView(password, 'password');
  salt = getArrayBufferOrView(salt, 'salt');
  validateInt32(keylen, 'keylen', 0);
  let { N, r, p, maxmem } = kScryptDefaults;
  if (options && options !== kScryptDefaults) {
    const pick = (short, long, value) => {
      const has = options[short] !== undefined;
      if (has) validateUint32(value = options[short], short);
      if (options[long] !== undefined) {
        if (has) throw new ERR_INCOMPATIBLE_OPTION_PAIR(short, long);
        validateUint32(value = options[long], long);
      }
      return value;
    };
    N = pick('N', 'cost', N) || kScryptDefaults.N;
    r = pick('r', 'blockSize', r) || kScryptDefaults.r;
    p = pick('p', 'parallelization', p) || kScryptDefaults.p;
    if (options.maxmem !== undefined) validateInteger(maxmem = options.maxmem, 'maxmem', 0);
    if (maxmem === 0) maxmem = kScryptDefaults.maxmem;
  }
  const bits = Math.log2(N);
  if (N < 2 || !Number.isInteger(bits)) throw cryptoError('INVALID_SCRYPT_PARAMS');
  if (p > (2 ** 30 - 1) / r || (16 * r <= 63 && bits >= 16 * r) || 128 * r * (N + p + 2) > maxmem) throw cryptoError('INVALID_SCRYPT_PARAMS', `Invalid scrypt params: ${osslText('EVP', 172, 'memory limit exceeded')}`);
  return function* () {
    if (keylen === 0) return Buffer.alloc(0);
    const out = yield [sys.cryptoDerive, 2, password, salt, bits, r, p, keylen];
    if (out === -2) throw jobError('scrypt derivation failed', noMemory());
    if (typeof out === 'number') throw cryptoError('INVALID_SCRYPT_PARAMS');
    return wrap(out);
  };
}
function scrypt(password, salt, keylen, options, callback = kScryptDefaults) {
  if (callback === kScryptDefaults) { callback = options; options = kScryptDefaults; }
  let compute, late;
  try { compute = checkScrypt(password, salt, keylen, options); } catch (e) { if (e.code !== 'ERR_CRYPTO_INVALID_SCRYPT_PARAMS') throw e; late = e; }
  validateFunction(callback, 'callback');
  if (late) throw late;
  deliver('SCRYPTREQUEST', compute, callback);
}
const scryptSync = function scryptSync(password, salt, keylen, options = kScryptDefaults) { return runNow(checkScrypt(password, salt, keylen, options)); };

const kArgon2 = ['argon2d', 'argon2i', 'argon2id'];
function checkArgon2(algorithm, parameters) {
  validateString(algorithm, 'algorithm');
  validateOneOf(algorithm, 'algorithm', kArgon2);
  validateObject(parameters, 'parameters');
  const { parallelism, tagLength, memory, passes } = parameters, max = 2 ** 32 - 1;
  const bytes = (name, min) => {
    const v = getArrayBufferOrView(parameters[name], `parameters.${name}`);
    validateInteger(v.byteLength, `parameters.${name}.byteLength`, min, max);
    return v;
  };
  const message = bytes('message', 0), nonce = bytes('nonce', 8);
  validateInteger(parallelism, 'parameters.parallelism', 1, 2 ** 24 - 1);
  validateInteger(tagLength, 'parameters.tagLength', 4, max);
  validateInteger(memory, 'parameters.memory', 8 * parallelism, max);
  validateUint32(passes, 'parameters.passes', true);
  const secret = parameters.secret === undefined ? '' : bytes('secret', 0);
  const associatedData = parameters.associatedData === undefined ? '' : bytes('associatedData', 0);
  return function* () { return wrap(yield* argon2Bits(kArgon2.indexOf(algorithm), message, nonce, secret, associatedData, parallelism, memory, passes, tagLength)); };
}
function* argon2Bits(type, message, nonce, secret, data, lanes, memory, passes, length) {
  const out = yield [sys.cryptoDerive, 3, type, message, nonce, secret, data, lanes, memory, passes, length];
  if (out === -2) {
    const e = jobError('Argon2 derivation failed', noMemory());
    e.opensslErrorStack.unshift(osslText('PROV', 235, 'invalid memory size'));
    throw e;
  }
  if (typeof out === 'number') throw cryptoError('OPERATION_FAILED');
  return out;
}
function argon2(algorithm, parameters, callback) {
  const compute = checkArgon2(algorithm, parameters);
  validateFunction(callback, 'callback');
  deliver('ARGON2REQUEST', compute, callback);
}
function argon2Sync(algorithm, parameters) { return runNow(checkArgon2(algorithm, parameters)); }

module.exports = { pbkdf2, pbkdf2Sync, hkdf, hkdfSync, scrypt, scryptSync, argon2, argon2Sync, argon2Bits };
