'use strict';
// generatePrime and checkPrime.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateBoolean, validateFunction, validateInt32, validateObject } = require('internal/validators');
const { kEmptyObject } = require('internal/util');
const { nativeError, osslError, bytesOf, isBytes, runJob, runNow, atOnce } = require('internal/crypto/util');

function fromBigInt(v, name) {
  if (v < 0) throw new ERR_OUT_OF_RANGE(name, '>= 0', v);
  const hex = v.toString(16);
  return Buffer.from(hex.padStart(hex.length + (hex.length % 2), '0'), 'hex');
}
const kNumberTypes = ['ArrayBuffer', 'TypedArray', 'Buffer', 'DataView', 'bigint'];
function numberBytes(v, name) {
  if (typeof v === 'bigint') return fromBigInt(v, name);
  if (!isBytes(v)) throw new ERR_INVALID_ARG_TYPE(name, kNumberTypes, v);
  return bytesOf(v);
}
const toBigInt = (b) => BigInt(`0x${b.toString('hex') || '0'}`);
/** So many rounds make 2^-128 the most a composite number can hope for. */
const kRounds = 64;
/** OpenSSL's numbers have no more bits. */
const kMostBits = 2 ** 29 - 64;
function* primeSteps(b, rounds = kRounds) { return (yield [sys.cryptoBn, 1, b, rounds]) === true; }
const isPrime = atOnce(primeSteps);

/** A random prime as an ArrayBuffer. */
function* makePrimeSteps(size, safe = false, add = undefined, rem = undefined) {
  if (size < 2 || (add === undefined && safe && size < 6 && size !== 3)) throw osslError('BN', 118, 'bits too small');
  if (size > kMostBits) throw osslError('BN', 114, 'bignum too long');
  const r = yield [sys.cryptoBn, 2, size, safe ? 1 : 0, add ?? '', add === undefined ? '' : rem ?? Buffer.from([safe ? 3 : 1])];
  if (typeof r === 'number') throw osslError('BN', 120, 'no suitable prime');
  return r;
}
function primeJob(size, options) {
  validateObject(options, 'options');
  const { safe = false, bigint = false } = options;
  let { add, rem } = options;
  validateBoolean(safe, 'options.safe');
  validateBoolean(bigint, 'options.bigint');
  if (add !== undefined) add = Buffer.from(numberBytes(add, 'options.add'));
  if (rem !== undefined) rem = Buffer.from(numberBytes(rem, 'options.rem'));
  if (add !== undefined) {
    const a = toBigInt(add);
    if (a === 0n) add = undefined;
    // p could only be the remainder itself
    else if (a.toString(2).length > size) throw nativeError(RangeError, 'ERR_OUT_OF_RANGE', 'invalid options.add');
    else if (rem !== undefined && a <= toBigInt(rem)) throw nativeError(RangeError, 'ERR_OUT_OF_RANGE', 'invalid options.rem');
  }
  return function* () { const p = yield* makePrimeSteps(size, safe, add, rem); return bigint ? toBigInt(Buffer.from(p)) : p; };
}
function generatePrime(size, options, callback) {
  validateInt32(size, 'size', 1);
  if (typeof options === 'function') { callback = options; options = kEmptyObject; }
  validateFunction(callback, 'callback');
  runJob('RANDOMPRIMEREQUEST', primeJob(size, options), (job, error, prime) => (error ? callback(error) : callback(undefined, prime)));
}
function generatePrimeSync(size, options = kEmptyObject) {
  validateInt32(size, 'size', 1);
  return runNow(primeJob(size, options));
}
function checkJob(candidate, options) {
  validateObject(options, 'options');
  const { checks = 0 } = options;
  validateInt32(checks, 'options.checks', 0);
  if (candidate.length > kMostBits / 8) throw osslError('BN', 114, 'bignum too long');
  const n = Buffer.from(candidate);
  return () => primeSteps(n, Math.max(checks, kRounds));
}
function checkPrime(candidate, options = kEmptyObject, callback) {
  candidate = numberBytes(candidate, 'candidate');
  if (typeof options === 'function') { callback = options; options = kEmptyObject; }
  validateFunction(callback, 'callback');
  runJob('CHECKPRIMEREQUEST', checkJob(candidate, options), (job, error, result) => Reflect.apply(callback, job, [error, result]));
}
function checkPrimeSync(candidate, options = kEmptyObject) { candidate = numberBytes(candidate, 'candidate'); return runNow(checkJob(candidate, options)); }
module.exports = { generatePrime, generatePrimeSync, checkPrime, checkPrimeSync, makePrimeSteps, makePrime: atOnce(makePrimeSteps), isPrime, toBigInt, fromBigInt };
