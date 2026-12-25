'use strict';
// ML-KEM together with a classical curve (draft-irtf-cfrg-hybrid-kems): the secret holds as long as one of the two does.
// A key is a CryptoKey with two records: that of ML-KEM, and that of the curve, which also keeps the seed both come from.
const { bytesOf, copyOf, digest } = require('internal/crypto/util');
const { KeyData, random, ecPublic, ecPrivate, rawPublicKey, rawPrivateKey, kRaw } = require('internal/crypto/keydata');
const { makeCryptoKey, slotsOf } = require('internal/crypto/keys');
const { agree } = require('internal/crypto/asym');
const { encapsulateBits, decapsulateBits } = require('internal/crypto/kem');
const { fail } = require('internal/crypto/webidl');
const { own, badKeyData, failure, kKem, checkUsages, notEmpty, common, checkJwk } = require('internal/crypto/webkeys');

/** pq and its lengths of public key and ciphertext; the curve, the length of its points, how much of the seed it gets, and the label. */
const kSuites = {
  '__proto__': null,
  'MLKEM768-P256': { pq: 'ml-kem-768', pub: 1184, ct: 1088, curve: 'prime256v1', point: 65, scalar: 32, seed: 128, label: 'MLKEM768-P256' },
  'MLKEM768-X25519': { pq: 'ml-kem-768', pub: 1184, ct: 1088, curve: undefined, point: 32, scalar: 32, seed: 32, label: '\\.//^\\' },
  'MLKEM1024-P384': { pq: 'ml-kem-1024', pub: 1568, ct: 1568, curve: 'secp384r1', point: 97, scalar: 48, seed: 48, label: 'MLKEM1024-P384' },
};
const suiteOf = (key) => kSuites[slotsOf(key).algorithm.name];

/** The first of the strings in a seed that is a private key of the curve. */
function groupPrivate({ curve, scalar }, seed) {
  if (curve === undefined) return rawPrivateKey('x25519', seed);
  for (let at = 0; at + scalar <= seed.length; at += scalar) { const key = ecPrivate(curve, seed.subarray(at, at + scalar)); if (key !== undefined) return key; }
  throw failure();
}
const groupPublic = ({ curve }, b) => (curve === undefined ? rawPublicKey('x25519', b) : b[0] === 4 ? ecPublic(curve, b) : undefined);
const pointOf = (key) => (key.kind === 'ec' ? key.point(false) : key.pub);
const encoded = ({ data, second }) => Buffer.concat([data.pub, pointOf(second)]);

function publicFromRaw(name, b, extractable, usages) {
  const s = kSuites[name];
  if (b.length !== s.pub + s.point) throw badKeyData();
  const pq = rawPublicKey(s.pq, b.subarray(0, s.pub)), group = groupPublic(s, b.subarray(s.pub));
  if (pq === undefined || group === undefined || kRaw[s.pq].checkPublic?.(pq) === false) throw badKeyData();
  return makeCryptoKey(pq, { name }, usages, extractable, group);
}
function privateFromSeed(name, seed, extractable, usages) {
  const s = kSuites[name];
  if (seed.length !== 32) throw badKeyData();
  const all = Buffer.from(sys.cryptoHash(5, 14, seed, 64 + s.seed)), group = groupPrivate(s, all.subarray(64)), pq = kRaw[s.pq].fromSeed(s.pq, copyOf(all.subarray(0, 64)));
  all.fill(0);
  return makeCryptoKey(pq, { name }, usages, extractable, new KeyData('private', group.kind, { ...group, hybridSeed: copyOf(seed) }));
}

function generateKey({ name }, extractable, usages) {
  checkUsages(name, usages, [...kKem.public, ...kKem.private]);
  const forPrivate = common(usages, kKem.private);
  notEmpty(forPrivate);
  const { job } = require('internal/crypto/webkeys');
  return job('KEYPAIRGENREQUEST', () => {
    const privateKey = privateFromSeed(name, random(32), extractable, forPrivate);
    return { publicKey: publicFromRaw(name, encoded(slotsOf(privateKey)), true, common(usages, kKem.public)), privateKey };
  });
}
function importKey(format, data, { name }, extractable, usages) {
  switch (format) {
    case 'raw-public': checkUsages(name, usages, kKem.public); return publicFromRaw(name, copyOf(bytesOf(data)), extractable, usages);
    case 'raw-seed': checkUsages(name, usages, kKem.private); return privateFromSeed(name, copyOf(bytesOf(data)), extractable, usages);
    case 'jwk': {
      const isPublic = data.priv === undefined;
      checkUsages(name, usages, isPublic ? kKem.public : kKem.private);
      checkJwk(data, 'AKP', extractable, usages, 'enc');
      if (data.alg !== name) throw fail('JWK "alg" Parameter and algorithm name mismatch', 'DataError');
      const pub = Buffer.from(data.pub, 'base64url');
      if (isPublic) return publicFromRaw(name, pub, extractable, usages);
      if (pub.length !== kSuites[name].pub + kSuites[name].point) throw badKeyData();
      const key = privateFromSeed(name, Buffer.from(data.priv, 'base64url'), extractable, usages);
      if (!encoded(slotsOf(key)).equals(pub)) throw badKeyData();
      return key;
    }
    default: return undefined;
  }
}
function exportKey(format, key) {
  const slots = slotsOf(key), { data: { type }, second: { hybridSeed }, algorithm: { name } } = slots;
  const need = (wanted) => { if (type !== wanted) throw fail(`Key must be a ${wanted} key`, 'InvalidAccessError'); };
  switch (format) {
    case 'raw-public': need('public'); return own(encoded(slots));
    case 'raw-seed': need('private'); return own(copyOf(hybridSeed));
    case 'jwk': {
      const r = { kty: 'AKP', alg: name, pub: encoded(slots).toString('base64url'), key_ops: [...slots.usages], ext: slots.extractable };
      if (type === 'private') r.priv = hybridSeed.toString('base64url');
      return r;
    }
    default: return undefined;
  }
}
function publicKeyOf(key, usages) {
  const slots = slotsOf(key), { name } = slots.algorithm;
  checkUsages(name, usages, kKem.public);
  return publicFromRaw(name, encoded(slots), true, usages);
}

const combine = (pq, dh, c, pub, { label }) => own(digest(10, Buffer.concat([pq, dh, c, pub, Buffer.from(label)])));
function encapsulate(key) {
  const s = suiteOf(key), { data, second } = slotsOf(key), pq = encapsulateBits(data), once = groupPrivate(s, random(s.seed)), c = pointOf(once);
  return { sharedKey: combine(pq.sharedKey, agree(once, second), c, pointOf(second), s), ciphertext: own(Buffer.concat([pq.ciphertext, c])) };
}
function decapsulate(key, ciphertext) {
  const s = suiteOf(key), { data, second } = slotsOf(key);
  if (ciphertext.length !== s.ct + s.point) throw failure();
  const c = ciphertext.subarray(s.ct), other = groupPublic(s, c);
  if (other === undefined) throw failure();
  return combine(decapsulateBits(data, ciphertext.subarray(0, s.ct)), agree(second, other), c, pointOf(second), s);
}

module.exports = { generateKey, importKey, exportKey, publicKeyOf, encapsulate, decapsulate };
