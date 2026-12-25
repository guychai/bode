'use strict';
// node:crypto. The algorithms are in src/crypto_*.blood; lib/internal/crypto/ has the classes.
const { deprecate } = require('internal/util');
const { cryptoError, nativeError, isBytes, byteLengthOf, kHashNames } = require('internal/crypto/util');
const { randomBytes, randomFill, randomFillSync, randomInt, randomUUID, randomUUIDv7 } = require('internal/crypto/random');
const { Hash, Hmac, hash } = require('internal/crypto/hash');
const { pbkdf2, pbkdf2Sync, hkdf, hkdfSync, scrypt, scryptSync, argon2, argon2Sync } = require('internal/crypto/kdf');

function createHash(algorithm, options) { return new Hash(algorithm, options); }
function createHmac(hmac, key, options) { return new Hmac(hmac, key, options); }
const getHashes = () => kHashNames.map(([name]) => name);

const wrongBuffer = (name) => nativeError(TypeError, 'ERR_INVALID_ARG_TYPE', `The "${name}" argument must be an instance of ArrayBuffer, Buffer, TypedArray, or DataView.`);
function timingSafeEqual(buf1, buf2) {
  if (!isBytes(buf1)) throw wrongBuffer('buf1');
  if (!isBytes(buf2)) throw wrongBuffer('buf2');
  if (byteLengthOf(buf1) !== byteLengthOf(buf2)) throw cryptoError('TIMING_SAFE_EQUAL_LENGTH');
  return sys.cryptoEqual(buf1, buf2);
}

module.exports = {
  argon2, argon2Sync, createHash, createHmac, getHashes, hkdf, hkdfSync, pbkdf2, pbkdf2Sync, randomBytes, randomFill, randomFillSync, randomInt, randomUUID, randomUUIDv7,
  scrypt, scryptSync, timingSafeEqual, hash,
  Hash: deprecate(Hash, 'crypto.Hash constructor is deprecated.', 'DEP0179'),
  Hmac: deprecate(Hmac, 'crypto.Hmac constructor is deprecated.', 'DEP0181'),
};
