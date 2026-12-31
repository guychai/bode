'use strict';
// What WebCrypto does with each algorithm: making, importing and exporting keys, and the operations on them. Arguments have been
// converted and normalized; what is thrown here at once is a DOMException, and what a job fails with becomes an OperationError.
const { isAnyArrayBuffer } = require('util/types');
const { wrap, osslError, bytesOf, byteLengthOf, copyOf, fromText, hashInfo, runJob } = require('internal/crypto/util');
const { KeyData, secretKey, readKey, random, trim, kRaw } = require('internal/crypto/keydata');
const { findCurve } = require('internal/crypto/curves');
const { makeCryptoKey, slotsOf, kUsages } = require('internal/crypto/keys');
const { validateAlgorithm, validateMaxBufferLength, validateKmacKeyLength, bigIntArrayToUnsignedInt, kNamedCurves, fail } = require('internal/crypto/webidl');

const DOMException = require('internal/domexception');
const kFailed = 'The operation failed for an operation-specific reason';
const failure = (cause) => new DOMException(kFailed, { name: 'OperationError', cause });
const badKeyData = (cause) => (cause === undefined ? fail('Invalid keyData', 'DataError') : new DOMException('Invalid keyData', { name: 'DataError', cause }));
const lower = (name) => name.toLowerCase();

/** Fulfils a promise with a value of ours, without a look at a `then` that scripts put on some prototype. */
function settle(resolve, value) {
  if (value === null || typeof value !== 'object') { resolve(value); return; }
  Object.defineProperty(value, 'then', { __proto__: null, value: undefined, configurable: true, enumerable: false, writable: true });
  try { resolve(value); } finally { delete value.then; }
}
/** A promise for what `compute` gives, and `then` makes of it. */
function job(type, compute, then = undefined) {
  return new Promise((resolve, reject) => {
    runJob(type, compute, (_, error, value) => {
      if (error !== undefined) { reject(failure(error)); return; }
      try { settle(resolve, then === undefined ? value : then(value)); } catch (e) { reject(e); }
    });
  });
}
/** An ArrayBuffer with just these bytes. */
const own = (b) => (isAnyArrayBuffer(b) ? b : b.byteOffset === 0 && b.buffer.byteLength === b.length ? b.buffer : copyOf(b).buffer);

// ---- usages

const set = (publicUsages, privateUsages) => ({ public: publicUsages, private: privateUsages });
const kCipher = ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'], kSign = set(['verify'], ['sign']), kDerive = set([], ['deriveKey', 'deriveBits']), kMac = ['sign', 'verify'];
const kKem = set(['encapsulateKey', 'encapsulateBits'], ['decapsulateKey', 'decapsulateBits']);
function checkUsages(name, usages, allowed) { for (let i = 0; i < usages.length; i++) if (!allowed.includes(usages[i])) throw fail(`Unsupported key usage for ${name} key`, 'SyntaxError'); }
function notEmpty(usages) { if (usages.length === 0) throw fail('Usages cannot be empty when creating a key.', 'SyntaxError'); }
const common = (usages, allowed) => usages.filter((u) => allowed.includes(u));

// ---- hashes and names in JWK

const kHashId = { '__proto__': null, 'SHA-1': 2, 'SHA-256': 4, 'SHA-384': 5, 'SHA-512': 6, 'SHA3-256': 10, 'SHA3-384': 11, 'SHA3-512': 12 };
const kShortHash = { '__proto__': null, 'SHA-1': '1', 'SHA-256': '256', 'SHA-384': '384', 'SHA-512': '512' };
/** The "alg" of a key, or undefined where there is none. */
function jwkAlg({ name, hash, length }) {
  const h = hash && kShortHash[hash.name];
  switch (name) {
    case 'RSASSA-PKCS1-v1_5': return h && `RS${h}`;
    case 'RSA-PSS': return h && `PS${h}`;
    case 'RSA-OAEP': return h && (h === '1' ? 'RSA-OAEP' : `RSA-OAEP-${h}`);
    case 'HMAC': return h && `HS${h}`;
    case 'KMAC128': case 'KMAC256': return `K${name.slice(4)}`;
    case 'ChaCha20-Poly1305': return 'C20P';
    case 'Ed25519': case 'Ed448': return name;
    default: return name.startsWith('AES-') ? `A${length}${name.slice(4)}` : undefined;
  }
}

const kStrings = { __proto__: null, RSA: ['n', 'e'], EC: ['crv', 'x', 'y'], OKP: ['crv', 'x'], oct: ['k'], AKP: ['alg', 'pub'] };
function validateKeyOps(ops, usages = undefined) {
  if (ops === undefined) return;
  if (!Array.isArray(ops)) { const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors'); throw new ERR_INVALID_ARG_TYPE('keyData.key_ops', 'Array', ops); }
  for (let i = 0; i < ops.length; i++) if (ops.indexOf(ops[i]) !== i) throw fail('Duplicate key operation', 'DataError');
  if (usages !== undefined) for (let i = 0; i < usages.length; i++) if (!ops.includes(usages[i])) throw fail('Key operations and usage mismatch', 'DataError');
}
/** The checks of a JWK that need no look at the key. */
function checkJwk(jwk, kty, extractable, usages, use) {
  if (typeof jwk.kty !== 'string') throw badKeyData();
  if (jwk.kty !== kty) throw fail('Invalid JWK "kty" Parameter', 'DataError');
  for (const k of kStrings[kty]) if (typeof jwk[k] !== 'string') throw badKeyData();
  if (kty === 'RSA' && jwk.d !== undefined) for (const k of ['p', 'q', 'dp', 'dq', 'qi']) if (typeof jwk[k] !== 'string') throw badKeyData();
  if (usages.length > 0 && jwk.use !== undefined && jwk.use !== use) throw fail('Invalid JWK "use" Parameter', 'DataError');
  validateKeyOps(jwk.key_ops, usages);
  if (jwk.ext === false && extractable) throw fail('JWK "ext" Parameter and extractable mismatch', 'DataError');
}
const wrongAlg = () => fail('JWK "alg" does not match the requested algorithm', 'DataError');
function read(input, wantPrivate) { try { return readKey(input, wantPrivate); } catch (e) { throw badKeyData(e); } }

// ---- secret keys

const kBlockBits = { '__proto__': null, 'SHA-1': 512, 'SHA-256': 512, 'SHA-384': 1024, 'SHA-512': 1024 };
function blockBits(name) { const n = kBlockBits[name]; if (n === undefined) throw fail('Explicit algorithm length member is required', 'NotSupportedError'); return n; }
const isAes = (name) => name.startsWith('AES-'), isKmac = (name) => name.startsWith('KMAC');
const secretUsages = (name) => (name === 'AES-KW' ? ['wrapKey', 'unwrapKey'] : name === 'HMAC' || isKmac(name) ? kMac : kCipher);

/** The first `length` bits. */
function truncate(length, bytes) {
  const b = copyOf(bytesOf(bytes).subarray(0, Math.ceil(length / 8)));
  if (length % 8 !== 0) b[b.length - 1] &= 0xff << (8 - length % 8);
  return b;
}
function generateSecret(algorithm, extractable, usages) {
  const { name, hash } = algorithm;
  checkUsages(name, usages, secretUsages(name));
  validateAlgorithm(algorithm, 'generateKey');
  let { length } = algorithm;
  if (name === 'HMAC') length ??= blockBits(hash.name); else if (isKmac(name)) length ??= +name.slice(4); else if (name === 'ChaCha20-Poly1305') length = 256;
  notEmpty(usages);
  const shown = name === 'ChaCha20-Poly1305' ? { name } : hash ? { name, length, hash } : { name, length };
  return job('KEYGENREQUEST', function* () {
    const b = Buffer.alloc(Math.ceil(length / 8));
    yield* require('internal/crypto/random').fillSteps(b, 0, b.length);
    return makeCryptoKey(secretKey(length % 8 === 0 ? b : truncate(length, b)), shown, usages, extractable);
  });
}
function importSecret(format, data, algorithm, extractable, usages) {
  const { name } = algorithm, mac = name === 'HMAC' || isKmac(name);
  if (mac) validateAlgorithm(algorithm, 'importKey');
  checkUsages(name, usages, secretUsages(name));
  let key;
  switch (format) {
    case 'raw': if (name !== 'HMAC' && (!isAes(name) || name === 'AES-OCB')) return undefined; // falls through
    case 'raw-secret': key = secretKey(bytesOf(data)); break;
    case 'KeyData': key = data; break;
    case 'jwk': {
      checkJwk(data, 'oct', extractable, usages, mac ? 'sig' : 'enc');
      if (mac && data.alg !== undefined && jwkAlg(algorithm) !== undefined && data.alg !== jwkAlg(algorithm)) throw wrongAlg();
      key = secretKey(fromText(data.k, 'base64url'));
      break;
    }
    default: return undefined;
  }
  let length = key.data.length * 8, shown;
  if (mac) {
    if (length === 0 && name === 'HMAC') throw fail('Zero-length key is not supported', 'DataError');
    if (algorithm.length !== undefined) {
      if (Math.ceil(algorithm.length / 8) !== key.data.length) throw fail('Invalid key length', 'DataError');
      if (algorithm.length % 8 !== 0) key = secretKey(truncate(algorithm.length, key.data));
      ({ length } = algorithm);
    }
    if (isKmac(name)) validateKmacKeyLength(length);
    shown = name === 'HMAC' ? { name, length, hash: algorithm.hash } : { name, length };
  } else {
    if (name === 'ChaCha20-Poly1305' ? length !== 256 : length !== 128 && length !== 192 && length !== 256) throw fail('Invalid key length', 'DataError');
    if (format === 'jwk' && data.alg !== undefined && data.alg !== jwkAlg({ name, length })) throw wrongAlg();
    shown = isAes(name) ? { name, length } : { name };
  }
  return makeCryptoKey(key, shown, usages, extractable);
}
/** Keys that only other keys are derived from. */
function importGeneric(format, data, { name }, extractable, usages) {
  // (Argon2 tells of the format first)
  const known = format === 'KeyData' || format === 'raw-secret' || (format === 'raw' && !name.startsWith('Argon2'));
  if (!known && name.startsWith('Argon2')) return undefined;
  if (extractable) throw fail(`${name} keys are not extractable`, 'SyntaxError');
  if (usages.some((u) => u !== 'deriveKey' && u !== 'deriveBits')) throw fail(`Unsupported key usage for a ${name} key`, 'SyntaxError');
  if (!known) return undefined;
  return makeCryptoKey(format === 'KeyData' ? data : secretKey(bytesOf(data)), { name }, usages, false);
}

// ---- key pairs

/** What keys of an algorithm may do, their type in JWK and node:crypto, and "use". */
function describe(name) {
  switch (name) {
    case 'RSASSA-PKCS1-v1_5': case 'RSA-PSS': return { usages: kSign, kty: 'RSA', kind: 'rsa', use: 'sig' };
    case 'RSA-OAEP': return { usages: set(['encrypt', 'wrapKey'], ['decrypt', 'unwrapKey']), kty: 'RSA', kind: 'rsa', use: 'enc' };
    case 'ECDSA': return { usages: kSign, kty: 'EC', kind: 'ec', use: 'sig', raw: true };
    case 'ECDH': return { usages: kDerive, kty: 'EC', kind: 'ec', use: 'enc', raw: true };
    case 'Ed25519': case 'Ed448': return { usages: kSign, kty: 'OKP', kind: lower(name), use: 'sig', raw: true };
    case 'X25519': case 'X448': return { usages: kDerive, kty: 'OKP', kind: lower(name), use: 'enc', raw: true };
    default: return { usages: name.startsWith('ML-DSA') ? kSign : kKem, kty: 'AKP', kind: lower(name), use: name.startsWith('ML-DSA') ? 'sig' : 'enc', seed: true };
  }
}
const isHybrid = (name) => name.startsWith('MLKEM');
const hybrids = () => require('internal/crypto/kem_hybrids');

function generatePair(algorithm, extractable, usages) {
  const { name } = algorithm, { usages: allowed, kind } = describe(name);
  checkUsages(name, usages, [...allowed.public, ...allowed.private]);
  validateAlgorithm(algorithm, 'generateKey');
  const forPrivate = common(usages, allowed.private);
  notEmpty(forPrivate);
  return job('KEYPAIRGENREQUEST', function* () {
    const { generateRsa, generateEc, generateRaw } = require('internal/crypto/keygen');
    let key, shown;
    if (kind === 'rsa') {
      const { modulusLength, publicExponent, hash } = algorithm;
      key = yield* generateRsa('rsa', modulusLength, bigIntArrayToUnsignedInt(publicExponent));
      shown = { name, modulusLength, publicExponent: trim(publicExponent), hash };
    } else if (kind === 'ec') {
      const { namedCurve } = algorithm;
      key = yield* generateEc(kNamedCurves[namedCurve]);
      shown = { name, namedCurve };
    } else { key = yield* generateRaw(kind); shown = { name }; }
    return { publicKey: makeCryptoKey(key.public, shown, common(usages, allowed.public), true), privateKey: makeCryptoKey(key, shown, forPrivate, extractable) };
  });
}
const kPrivateOnly = { '__proto__': null, 'ML-DSA-44': 2588, 'ML-DSA-65': 4060, 'ML-DSA-87': 4924, 'ML-KEM-512': 1660, 'ML-KEM-768': 2428, 'ML-KEM-1024': 3196 };
const kEcAlg = { __proto__: null, ES256: 'P-256', ES384: 'P-384', ES512: 'P-521' };
function importPair(format, data, algorithm, extractable, usages) {
  const { name, namedCurve } = algorithm, { usages: allowed, kty, kind, use, raw, seed } = describe(name);
  if (kind === 'ec') validateAlgorithm(algorithm, 'importKey');
  let key;
  switch (format) {
    case 'KeyData': checkUsages(name, usages, allowed[data.type]); key = data; break;
    case 'spki': checkUsages(name, usages, allowed.public); key = read({ data, format: 'der', type: format }, false); break;
    case 'pkcs8':
      checkUsages(name, usages, allowed.private);
      if (byteLengthOf(data) === kPrivateOnly[name]) throw fail(`Importing an ${name.slice(0, 6)} PKCS#8 key without a seed is not supported`, 'NotSupportedError');
      key = read({ data, format: 'der', type: format }, true);
      break;
    case 'jwk': {
      const isPublic = data[kty === 'AKP' ? 'priv' : 'd'] === undefined, { alg } = data;
      checkUsages(name, usages, isPublic ? allowed.public : allowed.private);
      checkJwk(data, kty, extractable, usages, use);
      if (kty === 'EC') {
        if (data.crv !== namedCurve) throw fail('JWK "crv" does not match the requested algorithm', 'DataError');
        if (name === 'ECDSA' && alg !== undefined && kEcAlg[alg] !== namedCurve) throw wrongAlg();
      } else if (kty === 'OKP') {
        if (data.crv !== name) throw fail('JWK "crv" Parameter and algorithm name mismatch', 'DataError');
        if (alg !== undefined && use === 'sig' && alg !== name && alg !== 'EdDSA') throw wrongAlg();
      } else if (kty === 'AKP') { if (alg !== name) throw fail('JWK "alg" Parameter and algorithm name mismatch', 'DataError'); } else if (alg !== undefined && alg !== jwkAlg(algorithm)) throw wrongAlg();
      key = read({ data, format }, !isPublic);
      break;
    }
    case 'raw': if (!raw) return undefined; // falls through
    case 'raw-public':
      if (!raw && !seed) return undefined;
      checkUsages(name, usages, allowed.public);
      key = read({ data, format: 'raw-public', type: kind, namedCurve: kNamedCurves[namedCurve] }, false);
      break;
    case 'raw-seed':
      if (!seed) return undefined;
      checkUsages(name, usages, allowed.private);
      key = read({ data, format, type: kind }, true);
      break;
    default: return undefined;
  }
  if (key.kind !== kind) throw fail('Invalid key type', 'DataError');
  let shown = { name };
  if (kind === 'ec') {
    if (key.curve !== kNamedCurves[namedCurve]) throw fail('Named curve mismatch', 'DataError');
    // points were checked when they were read, but not whether that of a private key is its own
    if (key.type === 'private' && format !== 'KeyData' && !wrap(findCurve(key.curve).run(1, key.d)).equals(key.xy)) throw badKeyData();
    if (key.compressed || key.explicit) key = new KeyData(key.type, 'ec', { ...key, compressed: false, explicit: false });
    shown = { name, namedCurve };
  } else if (kind === 'rsa') shown = { name, modulusLength: key.bits, publicExponent: trim(key.e), hash: algorithm.hash };
  return makeCryptoKey(key, shown, usages, extractable);
}
/** getPublicKey(): the other half of a private key, as a key that can be exported. */
function publicKeyOf(key, usages) {
  const { data, algorithm } = slotsOf(key);
  return isHybrid(algorithm.name) ? hybrids().publicKeyOf(key, usages) : importPair('KeyData', data.public, algorithm, true, usages);
}

// ---- all keys

const isSecret = (name) => isAes(name) || name === 'HMAC' || isKmac(name) || name === 'ChaCha20-Poly1305';
const isGeneric = (name) => name === 'HKDF' || name === 'PBKDF2' || name.startsWith('Argon2');
function importerOf(name) { return isSecret(name) ? importSecret : isGeneric(name) ? importGeneric : isHybrid(name) ? hybrids().importKey : importPair; }
const generateKey = (algorithm, extractable, usages) => (isSecret(algorithm.name) ? generateSecret : isHybrid(algorithm.name) ? hybrids().generateKey : generatePair)(algorithm, extractable, usages);
function importKey(format, data, algorithm, extractable, usages) {
  const key = importerOf(algorithm.name)(format, data, algorithm, extractable, usages);
  if (key === undefined) throw fail(`Unable to import ${algorithm.name} using ${format} format`, 'NotSupportedError');
  const { data: { type }, usages: got } = slotsOf(key);
  if (type !== 'public' && got.length === 0) throw fail(`Usages cannot be empty when importing a ${type} key.`, 'SyntaxError');
  return key;
}
/** KeyObject.prototype.toCryptoKey */
function fromKeyData(data, algorithm, extractable, usages) {
  const { name } = algorithm;
  if (isHybrid(name) || (data.type === 'secret') !== (isSecret(name) || isGeneric(name))) throw fail('Unrecognized algorithm name', 'NotSupportedError');
  return importKey('KeyData', data, algorithm, extractable, usages);
}

function exportJwk({ data, algorithm, usages, extractable }) {
  const alg = jwkAlg(algorithm), r = { key_ops: [...usages], ext: extractable, ...(alg !== undefined && { alg }) };
  // the members are the key's own even where Object.prototype has setters for them
  return { ...r, ...data.jwk() };
}
function exportAs(format, key) {
  const slots = slotsOf(key), { data, algorithm: { name } } = slots, { type } = data;
  if (isSecret(name)) {
    if (format === 'jwk') return exportJwk(slots);
    if (format === 'raw-secret' || (format === 'raw' && (name === 'HMAC' || (isAes(name) && name !== 'AES-OCB')))) return copyOf(data.data).buffer;
    return undefined;
  }
  if (isHybrid(name)) return hybrids().exportKey(format, key);
  const { raw, seed } = describe(name);
  const need = (wanted) => { if (type !== wanted) throw fail(`Key must be a ${wanted} key`, 'InvalidAccessError'); };
  switch (format) {
    case 'jwk': return exportJwk(slots);
    case 'spki': need('public'); return own(data.export('der', format));
    case 'pkcs8': need('private'); if (seed) data.needSeed(); return own(data.export('der', format));
    case 'raw': if (!raw) return undefined; // falls through
    case 'raw-public': if (!raw && !seed) return undefined; need('public'); return own(data.rawPublic());
    case 'raw-seed': if (!seed) return undefined; need('private'); return own(data.rawSeed());
    default: return undefined;
  }
}
function exportKey(format, key) {
  const { data: { type }, algorithm: { name }, extractable } = slotsOf(key);
  if (isGeneric(name)) throw fail(`${name} key export is not supported`, 'NotSupportedError');
  if (!extractable) throw fail('key is not extractable', 'InvalidAccessError');
  let r;
  try { r = exportAs(format, key); } catch (e) { throw e instanceof DOMException ? e : failure(e); }
  if (r === undefined) throw fail(`Unable to export ${name} ${type} key using ${format} format`, 'NotSupportedError');
  return r;
}

// ---- digests

function hash(algorithm, data) {
  validateMaxBufferLength(data, 'data');
  validateAlgorithm(algorithm, 'digest');
  const { name, outputLength, customization = '', domainSeparation = 0x1f } = algorithm, bytes = outputLength / 8, wide = name.endsWith('256') ? 1 : 0;
  return job('HASHREQUEST', function* () {
    if (name.startsWith('cSHAKE')) return yield [sys.cryptoHash, 5, wide ? 14 : 13, data, bytes];
    if (name.startsWith('Turbo')) return yield [sys.cryptoHash, 10, wide, domainSeparation, data, bytes];
    if (name.startsWith('KT')) return yield [sys.cryptoHash, 11, wide, data, customization, bytes];
    return yield [sys.cryptoHash, 5, kHashId[name], data, hashInfo(kHashId[name]).length];
  });
}

// ---- signatures

const equal = (a, b) => a.length === b.length && sys.cryptoEqual(a, b);
function* kmac(key, data, { name, customization = '', outputLength }) {
  const { length } = key.data;
  if (length < 4 || length > 512) throw osslError('PROV', 105, 'invalid key length');
  if (byteLengthOf(customization) > 512) throw osslError('PROV', 111, 'invalid custom length');
  const slot = sys.cryptoHash(8, name === 'KMAC256' ? 1 : 0, key.data, customization);
  yield [sys.cryptoHash, 1, slot, copyOf(data)];
  return wrap(sys.cryptoHash(9, slot, outputLength / 8, 0));
}
/** Signs, or verifies when there is a signature. */
function signVerify(key, data, algorithm, signature) {
  const { data: k, algorithm: { name, hash: h } } = slotsOf(key), signing = signature === undefined;
  let compute;
  if (name === 'HMAC' || isKmac(name)) {
    if (name !== 'HMAC') validateAlgorithm(algorithm, 'sign');
    compute = function* () {
      const given = signing ? undefined : copyOf(bytesOf(signature));
      const mac = name === 'HMAC' ? wrap(yield [sys.cryptoHash, 7, kHashId[h.name], k.data, data]) : yield* kmac(k, bytesOf(data), algorithm);
      return signing ? own(mac) : equal(mac, given);
    };
  } else {
    const type = signing ? 'private' : 'public', { signMessage, verifyMessage } = require('internal/crypto/asym').steps;
    if (k.type !== type) throw fail(`Key must be a ${type} key`, 'InvalidAccessError');
    let id, options;
    if (name === 'ECDSA') { id = kHashId[algorithm.hash.name]; options = { p1363: true }; } else if (h !== undefined) {
      const { saltLength } = algorithm;
      if (name === 'RSA-PSS' && saltLength > 0x7fffffff) { if (signing) throw fail(kFailed, 'OperationError'); return false; }
      id = kHashId[h.name];
      options = name === 'RSA-PSS' ? { padding: 6, saltLength } : { padding: 1 };
    } else { validateAlgorithm(algorithm, 'sign'); options = { context: algorithm.context }; }
    if (options.context !== undefined) options.context = copyOf(options.context);
    compute = function* () { return signing ? own(yield* signMessage(k, id, bytesOf(data), options)) : yield* verifyMessage(k, id, bytesOf(data), copyOf(signature), options); };
  }
  return job('SIGNREQUEST', compute);
}

// ---- encryption

const badMessage = () => require('internal/errors').withoutStack(() => new Error('Cipher job failed'));
/** One pass of a cipher; with a tag length, the tag goes behind the text. */
function* pass(encrypting, cipher, key, iv, data, tagLength = undefined, aad = undefined) {
  const { CipherHandle } = require('internal/crypto/cipher'), h = new CipherHandle(encrypting, cipher, key, iv, tagLength);
  if (tagLength !== undefined && !encrypting) {
    const at = data.length - tagLength;
    if (at < 0) throw badMessage();
    h.setAuthTag(data.subarray(at));
    data = data.subarray(0, at);
  }
  if (aad !== undefined && aad.length > 0) h.setAAD(aad, data.length);
  const head = yield* h.updateSteps(data);
  let tail;
  try { tail = h.final(); } catch (e) { head.fill(0); throw tagLength === undefined ? e : badMessage(); }
  const parts = [head];
  if (tail.length > 0) parts.push(tail);
  if (tagLength !== undefined && encrypting) parts.push(h.getAuthTag());
  return own(parts.length === 1 ? head : Buffer.concat(parts));
}
/** AES-CTR whose counter is only the last `length` bits of the block; the rest never changes. */
function* ctr(cipher, key, block, length, data) {
  let left = 0n;
  const size = 1n << BigInt(length), blocks = BigInt(Math.ceil(data.length / 16));
  for (let i = 0; i < 16; i++) left = left << 8n | BigInt(block[i]);
  left = size - left % size;
  // a counter value that came again would show the difference of two blocks
  if (blocks > size) throw badMessage();
  if (blocks <= left) return yield* pass(true, cipher, key, block, data);
  const at = Number(left) * 16, again = copyOf(block);
  for (let i = 15, n = length; n > 0; i--, n -= 8) again[i] &= n >= 8 ? 0 : 0xff << n;
  return own(Buffer.concat([wrap(yield* pass(true, cipher, key, block, data.subarray(0, at))), wrap(yield* pass(true, cipher, key, again, data.subarray(at)))]));
}
const kWrapIv = Buffer.alloc(8, 0xa6);
function crypt(encrypting, algorithm, key, data) {
  validateMaxBufferLength(data, 'data');
  const { data: k, algorithm: { length, hash: h } } = slotsOf(key), { name, iv, tagLength = 128, additionalData } = algorithm;
  if (name === 'RSA-OAEP') {
    if (algorithm.label !== undefined) validateMaxBufferLength(algorithm.label, 'algorithm.label');
    if (k.type !== (encrypting ? 'public' : 'private')) throw fail('The requested operation is not valid for the provided key', 'InvalidAccessError');
    const { encrypt, decrypt } = require('internal/crypto/asym').steps, label = algorithm.label === undefined ? undefined : copyOf(algorithm.label);
    return function* () { return own(yield* (encrypting ? encrypt : decrypt)(k, bytesOf(data), { oaepHash: kHashId[h.name], label })); };
  }
  validateAlgorithm(algorithm, 'encrypt');
  // lent to a thread when there are many, and the caller may go on to write to its own
  const bytes = copyOf(data);
  switch (name) {
    case 'AES-CBC': return () => pass(encrypting, `aes-${length}-cbc`, k.data, iv, bytes);
    case 'AES-CTR': return () => ctr(`aes-${length}-ctr`, k.data, algorithm.counter, algorithm.length, bytes);
    case 'AES-KW': return function* () {
      if (bytes.length % 8 !== 0 || bytes.length < (encrypting ? 16 : 24)) throw badMessage();
      return yield* pass(encrypting, `aes${length}-wrap`, k.data, kWrapIv, bytes);
    };
    case 'ChaCha20-Poly1305': return () => pass(encrypting, 'chacha20-poly1305', k.data, iv, bytes, 16, additionalData);
    default: return () => pass(encrypting, `aes-${length}-${lower(name.slice(4))}`, k.data, iv, bytes, tagLength / 8, additionalData);
  }
}

// ---- derivation

function checkLength(length) {
  if (length === null) throw fail('length cannot be null', 'OperationError');
  if (length % 8) throw fail('length must be a multiple of 8', 'OperationError');
}
/** Refuses lengths and rounds that a derivation cannot do. */
function validateDerivation(algorithm, length) {
  const { name, hash: h, iterations } = algorithm;
  if (!isGeneric(name)) return;
  checkLength(length);
  if (name === 'HKDF' && length > 255 * hashInfo(kHashId[h.name]).length * 8) throw fail('length exceeds the maximum derived bit length', 'OperationError');
  if (name === 'PBKDF2') {
    if (iterations === 0) throw fail('iterations cannot be zero', 'OperationError');
    if (length !== 0 && iterations > 0x7fffffff) throw fail('iterations exceeds the implementation limit', 'OperationError');
  }
  if (name.startsWith('Argon2') && length < 32) throw fail('length must be >= 32', 'OperationError');
}
const kArgon2 = { __proto__: null, Argon2d: 0, Argon2i: 1, Argon2id: 2 };
/** Gives [compute, then] for job(). */
function derive(algorithm, key, length) {
  const { name, hash: h } = algorithm, { data: k, algorithm: shown } = slotsOf(key);
  validateDerivation(algorithm, length);
  if (name !== 'PBKDF2') validateAlgorithm(algorithm, 'deriveBits');
  if (isGeneric(name)) {
    if (length === 0) return [function* () { return new ArrayBuffer(0); }];
    const bytes = length / 8;
    switch (name) {
      case 'HKDF': return [function* () { return yield [sys.cryptoDerive, 1, kHashId[h.name], k.data, algorithm.salt, algorithm.info, bytes]; }];
      case 'PBKDF2': return [function* () { return yield [sys.cryptoDerive, 0, kHashId[h.name], k.data, algorithm.salt, algorithm.iterations, bytes]; }];
      default: {
        const { nonce, secretValue = '', associatedData = '', parallelism, memory, passes } = algorithm;
        return [() => require('internal/crypto/kdf').argon2Bits(kArgon2[name], k.data, nonce, secretValue, associatedData, parallelism, memory, passes, bytes)];
      }
    }
  }
  const { data: other, algorithm: theirs } = slotsOf(algorithm.public);
  if (k.type !== 'private') throw fail('baseKey must be a private key', 'InvalidAccessError');
  if (theirs.name !== shown.name) throw fail('The public and private keys must be of the same type', 'InvalidAccessError');
  if (theirs.name === 'ECDH' && theirs.namedCurve !== shown.namedCurve) throw fail('Named curve mismatch', 'InvalidAccessError');
  return [() => require('internal/crypto/asym').steps.agree(k, other), (secret) => {
    if (length === null) return own(secret);
    if (secret.length < Math.ceil(length / 8)) throw fail('derived bit length is too small', 'OperationError');
    return truncate(length, secret).buffer;
  }];
}

// ---- key encapsulation

function encapsulate(key) {
  if (slotsOf(key).data.type !== 'public') throw fail('Key must be a public key', 'InvalidAccessError');
  const { data, algorithm: { name } } = slotsOf(key);
  if (isHybrid(name)) return () => hybrids().encapsulate(key);
  return function* () { const { sharedKey, ciphertext } = yield* require('internal/crypto/kem').encapsulateBits(data); return { sharedKey: own(sharedKey), ciphertext: own(ciphertext) }; };
}
function decapsulate(key, ciphertext) {
  if (slotsOf(key).data.type !== 'private') throw fail('Key must be a private key', 'InvalidAccessError');
  const { data, algorithm: { name } } = slotsOf(key), c = copyOf(bytesOf(ciphertext));
  if (isHybrid(name)) return () => hybrids().decapsulate(key, c);
  return function* () { return own(yield* require('internal/crypto/kem').decapsulateBits(data, c)); };
}

module.exports = {
  job, settle, own, failure, badKeyData, kUsages, kKem, checkUsages, notEmpty, common, checkJwk, validateKeyOps, blockBits, kRaw,
  generateKey, importKey, fromKeyData, exportKey, publicKeyOf, hash, signVerify, crypt, derive, validateDerivation, encapsulate, decapsulate,
};
