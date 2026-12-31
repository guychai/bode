'use strict';
// What is done with asymmetric keys: signatures, encryption with RSA, and shared secrets; and the classes for signing.
const { codes: { ERR_CRYPTO_INCOMPATIBLE_KEY, ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE, ERR_CRYPTO_SIGN_KEY_REQUIRED, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateEncoding, validateFunction, validateObject, validateString } = require('internal/validators');
const { wrap, nativeError, cryptoError, osslError, osslText, hashId, hashInfo, requireDigest, unsupported, digest, bytesOf, copyOf, getArrayBufferOrView, runJob, perform, atOnce, digestSteps, isGivenAway, kHandle } = require('internal/crypto/util');
const { kRaw, kHashOid, hashAlg, kRsaParts, fit, bitLength, kMostBits, undecodable } = require('internal/crypto/keydata');
const { readDer, seq, octets, int, trim, oid, kNull } = require('internal/crypto/der');
const { isKeyObject, keyDataOf, kindName, privateKeyData, preparedKey, publicKeyData } = require('internal/crypto/keys');
const { findCurve } = require('internal/crypto/curves');
const { Writable } = require('stream');
const { isView } = ArrayBuffer;

const provider = (number, reason) => osslError('PROV', number, reason);
const wrongKeyType = () => osslError('EVP', 150, 'operation not supported for this keytype');
const notAllowed = () => provider(174, 'digest not allowed');
const badPadding = () => provider(165, 'illegal or unsupported padding mode');
const signFailure = (number, reason) => osslError('RSA', number, reason, [osslText('EVP', 234, 'provider signature failure'), osslText('PROV', 0x80004, 'RSA lib'), osslText('RSA', number, reason)]);
const kPkcs1 = 1, kNoPadding = 3, kOaep = 4, kPss = 6;
const kSm3 = 18, kEmptyName = Buffer.alloc(2);
const kSignedHashes = { rsa: (id) => !hashInfo(id).xof && id !== 16 && id !== 17 && id <= 19, dsa: (id) => (id >= 2 && id <= 12) };

// ---- RSA
//
// What takes long is made of steps for a thread, see internal/crypto/util.

/** The private operation on as many bytes as the modulus has. The result is checked before it gets here. */
function* rsaPrivate(key, em) {
  // with more than two primes it goes the long way, with d alone
  const r = yield [sys.cryptoRsa, 1, ...kRsaParts.map((k, i) => (key.oth && i > 2 ? '' : key[k])), em];
  if (typeof r === 'number') throw osslError('RSA', 0xC0103, 'internal error');
  return wrap(r);
}
/** The public operation; undefined when the input is not below the modulus. */
/** Why rsaPublic() gives nothing: a key beyond the limits of OpenSSL, or a number beyond the key. */
function publicFault({ bits, n, e }) {
  if (bits > 16384) return [105, 'modulus too large'];
  if (bigger(e, n) || (bits > 3072 && trim(e).length > 8)) return [101, 'bad e value'];
  return [132, 'data too large for modulus'];
}
function* rsaPublic(key, x) { const r = yield [sys.cryptoRsa, 0, key.n, key.e, x]; return typeof r === 'number' ? undefined : wrap(r); }

/** SM3 goes by the name of the signature in there. */
const kSm3InRsa = seq(oid('1.2.156.10197.1.504'), kNull);
/** What PKCS#1 v1.5 signs, padded to the modulus: the digest with its algorithm. */
function pkcs1Encode(id, hashed, size) {
  // MD5 with SHA-1 goes without a name, as TLS once had it
  const t = id === 19 ? hashed : seq(id === 18 ? kSm3InRsa : hashAlg(id), octets(hashed));
  if (t.length > size - 11) throw signFailure(112, 'digest too big for rsa key');
  return Buffer.concat([Buffer.from([0, 1]), Buffer.alloc(size - t.length - 3, 255), Buffer.alloc(1), t]);
}
/** The hashes and salt length PSS uses for a key, checked against what the key allows. */
function pssPlan(key, id, salt, signing) {
  const { pss } = key, h = hashInfo(id).length;
  if (pss) {
    if (pss.salt < 0) throw provider(112, 'invalid salt length');
    if (signing && salt !== undefined && salt < 0 && salt !== -1 && salt !== -3) throw provider(112, 'invalid salt length');
    salt ??= pss.salt;
    if (salt >= 0 && salt < pss.salt) throw provider(172, 'pss saltlen too small');
    if (salt === -1 && h < pss.salt) throw provider(172, 'pss saltlen too small');
    if (id !== pss.hash) throw notAllowed();
  }
  const room = Math.ceil((key.bits - 1) / 8) - h - 2;
  salt ??= -2;
  if (salt < -4) throw provider(112, 'invalid salt length');
  if (salt === -1) salt = h;
  else if (signing && salt < 0) salt = salt === -4 ? Math.min(room, h) : room;
  if (signing && (salt < 0 || salt > room)) throw signFailure(110, 'data too large for key size');
  return { mgf: pss?.mgf ?? id, salt };
}
function rsaPaddingFor(key, padding) {
  const pss = key.kind === 'rsa-pss';
  padding ??= pss ? kPss : kPkcs1;
  if (padding !== kPss && (pss || padding !== kPkcs1)) throw padding === kNoPadding && !pss ? provider(168, 'invalid padding mode') : badPadding();
  return padding;
}

// ---- signatures over a digest

/** A signature (r, s) as DER, or as the two numbers side by side. */
const joinDer = (rs) => { const n = rs.length / 2; return seq(int(rs.subarray(0, n)), int(rs.subarray(n))); };
/** r and s of a DER signature in one string; undefined when it is not exactly that. */
function splitDer(sig, n) {
  let r, s;
  try {
    const d = readDer(sig);
    if (d.raw.length !== sig.length) return undefined;
    const k = d.seq(2);
    [r, s] = k.map((x) => x.int());
    // one number, one encoding
    if (!seq(int(r), int(s)).equals(sig)) return undefined;
  } catch { return undefined; }
  return r.length > n || s.length > n ? undefined : Buffer.concat([fit(r, n), fit(s, n)]);
}
const halfOf = (key) => (key.curve ? findCurve(key.curve).qsize : Math.ceil(bitLength(key.q) / 8));

/** Whether a key can sign with a digest: what OpenSSL refuses is refused, with its errors. */
function checkDigest(key, id) {
  if (key.kind === 'sm2') { if (id !== kSm3) throw provider(122, 'invalid digest'); return; }
  if (key.kind === 'rsa' || key.kind === 'rsa-pss') { if (!kSignedHashes.rsa(id)) throw notAllowed(); } else if (key.kind === 'dsa') { if (!kSignedHashes.dsa(id)) throw notAllowed(); } else if (hashInfo(id).xof) throw provider(122, 'invalid digest');
}
function* signDigest(key, id, hashed, { padding, saltLength, p1363 }) {
  switch (key.kind) {
    case 'rsa': case 'rsa-pss': {
      checkDigest(key, id);
      const { size } = key;
      if (rsaPaddingFor(key, padding) === kPkcs1) return yield* rsaPrivate(key, pkcs1Encode(id, hashed, size));
      const { mgf, salt } = pssPlan(key, id, saltLength, true), em = sys.cryptoRsa(7, id, mgf, key.bits, hashed, salt);
      if (typeof em === 'number') throw signFailure(110, 'data too large for key size');
      return yield* rsaPrivate(key, wrap(em));
    }
    case 'dsa': case 'ec': {
      checkDigest(key, id);
      const r = yield key.kind === 'ec' ? findCurve(key.curve).call(3, key.d, hashed) : [sys.cryptoRsa, 9, key.p, key.q, key.g, key.x, hashed];
      // the order of the Oakley curves is no prime
      if (typeof r === 'number') throw key.curve?.startsWith('Oakley') ? osslError('EC', 0x80003, 'BN lib') : cryptoError('OPERATION_FAILED');
      return p1363 ? wrap(r) : joinDer(wrap(r));
    }
    case 'sm2': {
      checkDigest(key, id);
      const r = yield findCurve(key.curve).call(8, key.d, hashed);
      if (typeof r === 'number') throw cryptoError('OPERATION_FAILED');
      return joinDer(wrap(r));
    }
    default: throw wrongKeyType();
  }
}
/** SM2 signs the hash of its message after one of the curve, the public key and a name for the signer, which OpenSSL leaves empty. */
function sm2Message(key, data) {
  const [, a, b, g] = findCurve(key.curve).params;
  return Buffer.concat([digest(kSm3, Buffer.concat([kEmptyName, a, b, g, key.xy])), data]);
}
function* verifyDigest(key, id, hashed, sig, { padding, saltLength, p1363 }) {
  switch (key.kind) {
    case 'rsa': case 'rsa-pss': {
      checkDigest(key, id);
      const { size } = key, pkcs1 = rsaPaddingFor(key, padding) === kPkcs1, plan = pkcs1 ? undefined : pssPlan(key, id, saltLength, false);
      if (sig.length !== size) return false;
      const em = yield* rsaPublic(key, sig);
      if (em === undefined) return false;
      if (!pkcs1) return sys.cryptoRsa(8, id, plan.mgf, key.bits, hashed, em, plan.salt < 0 ? -1 : plan.salt);
      let want;
      try { want = pkcs1Encode(id, hashed, size); } catch { return false; }
      return sys.cryptoEqual(em, want);
    }
    case 'dsa': case 'ec': {
      checkDigest(key, id);
      const n = halfOf(key), rs = !p1363 ? splitDer(sig, n) : sig.length === 2 * n ? sig : undefined;
      if (rs === undefined) return false;
      const r = rs.subarray(0, n), s = rs.subarray(n);
      return (yield key.kind === 'ec' ? findCurve(key.curve).call(4, key.xy, hashed, r, s) : [sys.cryptoRsa, 10, key.p, key.q, key.g, key.y, hashed, r, s]) === true;
    }
    case 'sm2': {
      if (id !== kSm3) return false;
      const n = halfOf(key), rs = splitDer(sig, n);
      return rs !== undefined && (yield findCurve(key.curve).call(9, key.xy, hashed, rs.subarray(0, n), rs.subarray(n))) === true;
    }
    default: throw wrongKeyType();
  }
}
const isPure = (key) => key.kind === 'ed25519' || key.kind === 'ed448' || kRaw[key.kind]?.sign !== undefined;
const kNoContext = Buffer.alloc(0);
/** Signs whole messages: those of Ed25519 and its like go in unhashed. The digest is a number, or undefined for the usual one. */
function* signMessage(key, id, data, options) {
  if (isPure(key)) {
    const { context = kNoContext } = options;
    if (kRaw[key.kind].sign) return yield* kRaw[key.kind].sign(key, data, context);
    return wrap(yield [sys.cryptoEd, key.kind === 'ed448' ? 5 : 4, key.priv, data, context]);
  }
  if (key.kind === 'sm2') { id ??= kSm3; checkDigest(key, id); data = sm2Message(key, data); }
  id ??= key.pss?.hash ?? 4;
  checkHash(key, id);
  return yield* signDigest(key, id, yield* digestSteps(id, data), options);
}
function* verifyMessage(key, id, data, sig, options) {
  if (isPure(key)) {
    const { context = kNoContext } = options;
    if (kRaw[key.kind].verify) return yield* kRaw[key.kind].verify(key, data, context, sig);
    return (yield [sys.cryptoEd, key.kind === 'ed448' ? 7 : 6, key.pub, data, context, sig]) === true;
  }
  if (key.kind === 'sm2') { id ??= kSm3; checkDigest(key, id); data = sm2Message(key, data); }
  id ??= key.pss?.hash ?? 4;
  checkHash(key, id);
  return yield* verifyDigest(key, id, yield* digestSteps(id, data), sig, options);
}
/** No digest is made for keys that cannot sign, or with one that is refused. */
function checkHash(key, id) { if (key.type === 'secret' || !['rsa', 'rsa-pss', 'dsa', 'ec', 'sm2'].includes(key.kind)) throw wrongKeyType(); checkDigest(key, id); }

// ---- encryption with RSA

function checkRsa(key, op) {
  if (key.kind === 'rsa') return;
  // Node finds no error of OpenSSL's to report here
  if (key.kind === 'sm2' && op !== 'recover') throw new Error('error:00000000:lib(0)::reason(0)');
  throw key.kind === 'rsa-pss' ? provider(178, 'operation not supported for this keytype') : op === 'recover' ? osslError('EVP', 237, 'provider signature not supported') : wrongKeyType();
}
const rsaError = (number, reason, first = undefined) => osslError('RSA', number, reason, first ? [first, osslText('RSA', number, reason)] : undefined);
function* encrypt(key, data, { padding = kOaep, oaepHash = 2, label = kNoContext, mgf = oaepHash }) {
  checkRsa(key);
  const { size } = key;
  let em;
  switch (padding) {
    case kPkcs1: em = sys.cryptoRsa(3, size, data); break;
    case kOaep: em = sys.cryptoRsa(5, oaepHash, mgf, size, label, data); break;
    case kNoPadding: if (data.length < size) throw rsaError(122, 'data too small for key size'); em = data; break;
    default: throw rsaError(118, 'unknown padding type');
  }
  if (typeof em === 'number' || em.byteLength > size) throw rsaError(110, 'data too large for key size');
  const r = yield* rsaPublic(key, em);
  if (r === undefined) throw rsaError(...publicFault(key));
  return r;
}
function* decrypt(key, data, { padding = kOaep, oaepHash = 2, label = kNoContext, mgf = oaepHash }) {
  checkRsa(key);
  if (padding !== kPkcs1 && padding !== kOaep && padding !== kNoPadding) throw rsaError(118, 'unknown padding type');
  const { size } = key, failed = padding === kOaep ? osslText('PROV', 162, 'failed to decrypt') : undefined;
  if (data.length > size) throw rsaError(108, 'data greater than mod len', failed);
  if (data.length === 0) throw rsaError(111, 'data too small', failed);
  if (bigger(data, key.n)) throw rsaError(132, 'data too large for modulus', failed);
  const em = yield* rsaPrivate(key, data);
  if (padding === kNoPadding) return em;
  if (padding === kPkcs1) return wrap(sys.cryptoRsa(4, em, key.d, data));
  const r = sys.cryptoRsa(6, oaepHash, mgf, em, label);
  em.fill(0);
  if (typeof r === 'number') throw rsaError(121, 'oaep decoding error');
  return wrap(r);
}
/** Whether a >= n, of public numbers. */
function bigger(a, n) { a = trim(a); n = trim(n); return a.length === n.length ? a.compare(n) >= 0 : a.length > n.length; }
/** privateEncrypt: a signature without a digest. */
function* rawSign(key, data, padding = kPkcs1) {
  checkRsa(key);
  const { size } = key;
  if (padding === kOaep) throw badPadding();
  if (padding === kPss) throw provider(166, 'invalid digest length');
  let em = data;
  if (padding === kPkcs1) {
    if (data.length > size - 11) throw signFailure(110, 'data too large for key size');
    em = Buffer.concat([Buffer.from([0, 1]), Buffer.alloc(size - data.length - 3, 255), Buffer.alloc(1), data]);
  } else if (padding !== kNoPadding) throw badPadding();
  else if (data.length < size) throw signFailure(122, 'data too small for key size');
  else if (data.length > size) throw signFailure(110, 'data too large for key size');
  if (bigger(em, key.n)) throw signFailure(132, 'data too large for modulus');
  return yield* rsaPrivate(key, em);
}
/** publicDecrypt: what such a signature says. */
function* rawRecover(key, sig, padding = kPkcs1) {
  checkRsa(key, 'recover');
  const { size } = key;
  if (padding !== kPkcs1 && padding !== kNoPadding) throw badPadding();
  if (sig.length > size) throw signFailure(108, 'data greater than mod len');
  const em = yield* rsaPublic(key, sig);
  if (em === undefined) throw signFailure(...publicFault(key));
  if (padding === kNoPadding) return em;
  let i = 2;
  while (i < size && em[i] === 255) i++;
  if (em[0] !== 0) throw signFailure(138, 'invalid padding');
  if (em[1] !== 1) throw signFailure(106, 'block type is not 01');
  if (i === size || em[i] !== 0) throw signFailure(102, 'bad fixed header decrypt');
  if (i < 10) throw signFailure(103, 'bad pad byte count');
  return Buffer.from(em.subarray(i + 1));
}

// ---- shared secrets

function* agree(own, other) {
  if (own.kind !== other.kind) throw wrongKeyType();
  switch (own.kind) {
    case 'x25519': case 'x448': {
      const r = wrap(yield [sys.cryptoEd, own.kind === 'x448' ? 1 : 0, own.priv, other.pub]);
      // a point of small order: the result would be known to everybody
      if (sys.cryptoEqual(r, Buffer.alloc(r.length))) throw provider(164, 'failed during derivation');
      return r;
    }
    case 'ec': {
      if (own.curve !== other.curve) throw provider(203, 'mismatching domain parameters');
      const r = yield findCurve(own.curve).call(2, own.d, other.xy);
      if (typeof r === 'number') throw cryptoError('OPERATION_FAILED');
      return wrap(r);
    }
    case 'dh': {
      if (!own.p.equals(other.p) || !own.g.equals(other.g)) throw provider(203, 'mismatching domain parameters');
      const { p } = own, y = trim(other.y);
      // from 2 to p - 2: the others give away or fix the result
      const last = Buffer.from(p); last[last.length - 1] -= 1;
      if ((y.length === 1 && y[0] < 2) || bigger(y, last)) throw cryptoError('OPERATION_FAILED', 'Deriving bits failed');
      if (bitLength(p) > kMostBits) throw osslError('DH', 103, 'modulus too large');
      // A key with q says in which group it is. A value outside of that would tell the secret key by the small groups of p - 1, a part each time (SP 800-56A, 5.6.2.3.1)
      if (own.q !== undefined) {
        const one = trim(wrap(yield [sys.cryptoBn, 0, y, own.q, p]));
        if (one.length !== 1 || one[0] !== 1) throw cryptoError('OPERATION_FAILED', 'Deriving bits failed');
      }
      const z = wrap(yield [sys.cryptoBn, 0, y, own.x, p]);
      if (isGivenAway(z, p)) throw osslError('DH', 128, 'invalid secret');
      return z;
    }
    default: throw wrongKeyType();
  }
}
const kAgreeing = ['dh', 'ec', 'x448', 'x25519'];
function diffieHellman(options, callback) {
  validateObject(options, 'options');
  if (callback !== undefined) validateFunction(callback, 'callback');
  const { privateKey, publicKey } = options;
  if (privateKey == null) throw new ERR_INVALID_ARG_VALUE('options.privateKey', privateKey);
  if (publicKey == null) throw new ERR_INVALID_ARG_VALUE('options.publicKey', publicKey);
  if (isKeyObject(privateKey) && privateKey.type !== 'private') throw new ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE(privateKey.type, 'private');
  if (isKeyObject(publicKey) && publicKey.type === 'secret') throw new ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE(publicKey.type, 'private or public');
  if (isKeyObject(privateKey) && isKeyObject(publicKey)) {
    const a = kindName(keyDataOf(privateKey)), b = kindName(keyDataOf(publicKey));
    if (a !== b || !kAgreeing.includes(a)) throw new ERR_CRYPTO_INCOMPATIBLE_KEY('key types for Diffie-Hellman', `${a} and ${b}`);
  }
  const other = publicKeyData(publicKey, 'options.publicKey'), own = privateKeyData(privateKey, 'options.privateKey');
  return later('DERIVEBITSREQUEST', () => agree(own, other), callback);
}
/** Does a computation now for its result, or later for a callback. */
function later(type, compute, callback) {
  if (callback === undefined) return perform(compute());
  runJob(type, compute, (job, error, result) => Reflect.apply(callback, job, error ? [error] : [null, result]));
}

// ---- options of node:crypto

function intOption(name, options) {
  const value = options[name];
  if (value === undefined || value === value >> 0) return value;
  throw new ERR_INVALID_ARG_VALUE(`options.${name}`, value);
}
function signOptions(options) {
  const padding = intOption('padding', options);
  let saltLength = intOption('saltLength', options);
  if (options.padding === kPss && saltLength === undefined) saltLength = -2;
  let p1363 = false;
  if (typeof options === 'object') {
    const { dsaEncoding = 'der' } = options;
    if (dsaEncoding === 'ieee-p1363') p1363 = true;
    else if (dsaEncoding !== 'der') throw new ERR_INVALID_ARG_VALUE('options.dsaEncoding', dsaEncoding);
  }
  return { padding, saltLength, p1363 };
}
function getContext(options) {
  if (options?.context === undefined) return undefined;
  if (!isView(options.context)) throw new ERR_INVALID_ARG_TYPE('options.context', ['Buffer', 'TypedArray', 'DataView'], options.context);
  return bytesOf(options.context);
}
function checkContext(key, id, options) {
  const { context } = options;
  if (context !== undefined && context.length > 255) throw nativeError(RangeError, 'ERR_OUT_OF_RANGE', 'context string must be at most 255 bytes');
  if (isPure(key)) { if (id !== undefined) throw provider(122, 'invalid digest'); } else if (context !== undefined && context.length > 0) throw cryptoError('OPERATION_FAILED', 'Context parameter is unsupported');
}
const algorithmId = (algorithm) => (algorithm == null ? undefined : requireDigest(algorithm));

function signOneShot(algorithm, data, key, callback) {
  if (algorithm != null) validateString(algorithm, 'algorithm');
  if (callback !== undefined) validateFunction(callback, 'callback');
  data = bytesOf(getArrayBufferOrView(data, 'data'));
  if (!key) throw new ERR_CRYPTO_SIGN_KEY_REQUIRED();
  const options = signOptions(key);
  options.context = getContext(key);
  const own = privateKeyData(key), id = algorithmId(algorithm);
  return later('SIGNREQUEST', function* () { checkContext(own, id, options); return yield* signMessage(own, id, data, options); }, callback);
}
function verifyOneShot(algorithm, data, key, signature, callback) {
  if (algorithm != null) validateString(algorithm, 'algorithm');
  if (callback !== undefined) validateFunction(callback, 'callback');
  data = bytesOf(getArrayBufferOrView(data, 'data'));
  const options = signOptions(key);
  options.context = getContext(key);
  signature = (callback === undefined ? bytesOf : copyOf)(getArrayBufferOrView(signature, 'signature'));
  const own = publicKeyData(key), id = algorithmId(algorithm);
  return later('SIGNREQUEST', function* () { checkContext(own, id, options); return yield* verifyMessage(own, id, data, signature, options); }, callback);
}

// ---- Sign and Verify

class DigestHandle {
  constructor(algorithm) { this.id = hashId(algorithm); if (this.id === -1) throw unsupported(); if (this.id === 0) throw cryptoError('INVALID_DIGEST', 'Invalid digest'); const { Hash } = require('internal/crypto/hash'); this.hash = new Hash(algorithm, hashInfo(this.id).xof ? { outputLength: hashInfo(this.id).length } : undefined); }
  finish(key) {
    if (this.hash === undefined) throw cryptoError('OPERATION_FAILED', 'Not initialised');
    const { hash } = this;
    this.hash = undefined;
    if (isPure(key)) throw cryptoError('UNSUPPORTED_OPERATION');
    return hash.digest();
  }
}
function Sign(algorithm, options) {
  if (!(this instanceof Sign)) return new Sign(algorithm, options);
  validateString(algorithm, 'algorithm');
  this[kHandle] = new DigestHandle(algorithm);
  Reflect.apply(Writable, this, [options]);
}
function Verify(algorithm, options) {
  if (!(this instanceof Verify)) return new Verify(algorithm, options);
  validateString(algorithm, 'algorithm');
  this[kHandle] = new DigestHandle(algorithm);
  Reflect.apply(Writable, this, [options]);
}
for (const C of [Sign, Verify]) { Object.setPrototypeOf(C.prototype, Writable.prototype); Object.setPrototypeOf(C, Writable); }
Sign.prototype._write = Verify.prototype._write = function _write(chunk, encoding, callback) { this.update(chunk, encoding); callback(); };
Sign.prototype.update = Verify.prototype.update = function update(data, encoding) {
  if (typeof data === 'string') validateEncoding(data, encoding);
  else if (!isView(data)) throw new ERR_INVALID_ARG_TYPE('data', ['string', 'Buffer', 'TypedArray', 'DataView'], data);
  if (this[kHandle].hash === undefined) throw cryptoError('OPERATION_FAILED', 'Not initialised');
  this[kHandle].hash.update(data, encoding);
  return this;
};
Sign.prototype.sign = function sign(privateKey, encoding) {
  if (!privateKey) throw new ERR_CRYPTO_SIGN_KEY_REQUIRED();
  const key = privateKeyData(privateKey, 'privateKey'), options = signOptions(privateKey), h = this[kHandle];
  const ret = perform(signDigest(key, h.id, h.finish(key), options));
  return encoding && encoding !== 'buffer' ? ret.toString(encoding) : ret;
};
Verify.prototype.verify = function verify(key, signature, sigEncoding) {
  signature = bytesOf(getArrayBufferOrView(signature, 'signature', sigEncoding));
  const own = publicKeyData(key, 'key'), options = signOptions(key), h = this[kHandle];
  return perform(verifyDigest(own, h.id, h.finish(own), signature, options));
};

// ---- publicEncrypt and its like

function rsaCall(isPublic, compute) {
  return (options, buffer) => {
    const key = preparedKey(options, isPublic), { padding, encoding, oaepLabel } = options;
    let { oaepHash, mgf1Hash: mgf } = options;
    if (oaepHash !== undefined) validateString(oaepHash, 'key.oaepHash');
    if (mgf !== undefined) validateString(mgf, 'key.mgf1Hash');
    let label;
    if (oaepLabel !== undefined) label = bytesOf(getArrayBufferOrView(oaepLabel, 'key.oaepLabel', encoding));
    buffer = bytesOf(getArrayBufferOrView(buffer, 'buffer', encoding));
    if ((oaepHash !== undefined && (oaepHash = hashId(oaepHash)) <= 0) || (mgf !== undefined && (mgf = hashId(mgf)) <= 0)) throw nativeError(Error, 'ERR_OSSL_EVP_INVALID_DIGEST', 'Invalid digest used');
    return perform(compute(key(), buffer, { padding, oaepHash, label, mgf }));
  };
}
const publicEncrypt = rsaCall(true, encrypt), publicDecrypt = rsaCall(true, (key, data, { padding }) => rawRecover(key, data, padding));
const privateEncrypt = rsaCall(false, (key, data, { padding }) => rawSign(key, data, padding)), privateDecrypt = rsaCall(false, decrypt);

module.exports = {
  Sign, Verify, signOneShot, verifyOneShot, publicEncrypt, publicDecrypt, privateEncrypt, privateDecrypt, diffieHellman, later,
  // as steps, and for those who want the result at once
  steps: { agree, encrypt, decrypt, signMessage, verifyMessage },
  agree: atOnce(agree), encrypt: atOnce(encrypt), decrypt: atOnce(decrypt), signMessage: atOnce(signMessage), verifyMessage: atOnce(verifyMessage),
  isPure, splitDer, kHashOid, undecodable,
};
