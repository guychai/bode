'use strict';
// encapsulate and decapsulate: a fresh secret for whoever holds the private key. RSASVE for RSA, DHKEM (RFC 9180) for curves.
const { validateFunction } = require('internal/validators');
const { wrap, cryptoError, bytesOf, copyOf, getArrayBufferOrView, hashInfo } = require('internal/crypto/util');
const { kRaw, kRsaParts, fit, trim, ecPublic, rawPublicKey } = require('internal/crypto/keydata');
const { privateKeyInput, publicKeyData } = require('internal/crypto/keys');
const { steps: { agree }, later } = require('internal/crypto/asym');

/** The number of the KEM and of its hash. */
const kSuites = { __proto__: null, prime256v1: [0x10, 4], secp384r1: [0x11, 5], secp521r1: [0x12, 6], x25519: [0x20, 4], x448: [0x21, 6] };
const suiteOf = (key) => kSuites[key.kind === 'ec' ? key.curve : key.kind];
const encoded = (key) => (key.kind === 'ec' ? key.point(false) : key.pub);
function derive([id, hash], dh, enc, own) {
  const { length } = hashInfo(hash), suite = Buffer.from([...Buffer.from('HPKE-v1KEM'), 0, id]);
  // LabeledExtract and LabeledExpand, which together are one HKDF
  const info = Buffer.concat([Buffer.from([0, length]), suite, Buffer.from('shared_secret'), enc, own]);
  return wrap(sys.cryptoDerive(1, hash, Buffer.concat([suite, Buffer.from('eae_prk'), dh]), Buffer.alloc(0), info, length));
}
function* encapsulateTo(key) {
  if (key.kind === 'rsa') {
    const { size } = key;
    let z;
    do z = fit(wrap(sys.cryptoBn(3, key.n)), size); while (trim(z).length === 1 && z[size - 1] < 2);
    const c = yield [sys.cryptoRsa, 0, key.n, key.e, z];
    return typeof c === 'number' ? undefined : { sharedKey: z, ciphertext: wrap(c) };
  }
  if (kRaw[key.kind]?.encapsulate) return yield* kRaw[key.kind].encapsulate(key);
  const suite = suiteOf(key);
  if (suite === undefined) return undefined;
  const { generateEc, generateRaw } = require('internal/crypto/keygen'), once = yield* key.kind === 'ec' ? generateEc(key.curve) : generateRaw(key.kind), enc = copyOf(encoded(once));
  return { sharedKey: derive(suite, yield* agree(once, key), enc, encoded(key)), ciphertext: enc };
}
function* decapsulateWith(key, c) {
  if (key.kind === 'rsa') {
    if (c.length !== key.size) return undefined;
    const x = trim(c), last = trim(key.n);
    // from 2 to n - 2; the others say nothing of the key and are their own secret
    if ((x.length === 1 && x[0] < 2) || (x.length === last.length && x.subarray(0, -1).equals(last.subarray(0, -1)) && x[x.length - 1] >= last[last.length - 1] - 1)) return undefined;
    const r = yield [sys.cryptoRsa, 1, ...kRsaParts.map((k, i) => (key.oth && i > 2 ? '' : key[k])), c];
    return typeof r === 'number' ? undefined : wrap(r);
  }
  if (kRaw[key.kind]?.decapsulate) return yield* kRaw[key.kind].decapsulate(key, c);
  const suite = suiteOf(key);
  if (suite === undefined) return undefined;
  const other = key.kind === 'ec' ? (c[0] === 4 ? ecPublic(key.curve, c) : undefined) : rawPublicKey(key.kind, c);
  return other === undefined ? undefined : derive(suite, yield* agree(key, other), c, encoded(key));
}
function* attempt(steps, what) {
  let r;
  try { r = yield* steps; } catch { /* one error for all */ }
  if (r === undefined) throw cryptoError('OPERATION_FAILED', `${what} failed`);
  return r;
}
const encapsulateBits = (key) => attempt(encapsulateTo(key), 'Encapsulation');
const decapsulateBits = (key, c) => attempt(decapsulateWith(key, c), 'Decapsulation');

function encapsulate(key, callback) {
  if (callback !== undefined) validateFunction(callback, 'callback');
  const own = publicKeyData(key);
  return later('KEMENCAPSULATEREQUEST', () => encapsulateBits(own), callback);
}
function decapsulate(key, ciphertext, callback) {
  if (callback !== undefined) validateFunction(callback, 'callback');
  const read = privateKeyInput(key), c = copyOf(bytesOf(getArrayBufferOrView(ciphertext, 'ciphertext'))), own = read();
  return later('KEMDECAPSULATEREQUEST', () => decapsulateBits(own, c), callback);
}
module.exports = { encapsulate, decapsulate, encapsulateBits, decapsulateBits };
