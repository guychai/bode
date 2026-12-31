'use strict';
// The groups keys are agreed in: curves, the finite fields of RFC 7919, ML-KEM, and ML-KEM together with a curve.
const { cryptoError, perform } = require('internal/crypto/util');
const { ecPublic, rawPublicKey, bitLength, fit, trim, random, kRaw } = require('internal/crypto/keydata');
const { fromBigInt } = require('internal/crypto/primes');
const { generateEc, generateRaw } = require('internal/crypto/keygen');
const { agree } = require('internal/crypto/asym');
const { findCurve } = require('internal/crypto/curves');
const { kAlert, SslError, innerError } = require('internal/tls/errors');
const { kLevelBits } = require('internal/tls/ciphers');

const badShare = () => new SslError(kAlert.illegalParameter, 108, 'bad key share');
const badPoint = () => new SslError(kAlert.illegalParameter, 306, 'bad ecpoint');
/** A curve. The client's half is made first; whoever has the other's public key, or what parse() makes of it, gets the secret. */
const curve = (kind, name) => ({
  parse: (other, compressed) => readShare(kind, name, other, compressed),
  generate() { const own = perform(kind === 'ec' ? generateEc(name) : generateRaw(kind)); return { share: kind === 'ec' ? own.point(false) : own.pub, finish: (other) => secretOf(own, other, kind, name) }; },
  respond(other) { const own = this.generate(); return { share: own.share, secret: own.finish(other) }; },
});
function secretOf(own, other, kind, name) {
  const key = Buffer.isBuffer(other) ? readShare(kind, name, other) : other;
  try { return agree(own, key); } catch { throw badShare(); }
}
/** Points are checked to be on the curve. TLS 1.3 only has the uncompressed form; up to TLS 1.2 a ClientHello offers the others too (`compressed`). */
function readShare(kind, name, other, compressed = false) {
  if (kind !== 'ec') { const key = tryKey(() => rawPublicKey(kind, other)); if (key === undefined) throw badPoint(); return key; }
  const { size, params: [p] } = findCurve(name), short = compressed && (other[0] === 2 || other[0] === 3), wrong = (number, reason) => innerError(kAlert.illegalParameter, 'elliptic curve routines', number, reason);
  if (other.length === 0) throw wrong(100, 'buffer too small');
  if ((!short && other[0] !== 4) || other.length !== 1 + (short ? 1 : 2) * size) throw wrong(102, 'invalid encoding');
  const key = tryKey(() => ecPublic(name, other));
  if (key !== undefined) return key;
  for (let at = 1; at < other.length; at += size) if (other.compare(p, 0, size, at, at + size) >= 0) throw wrong(102, 'invalid encoding');
  throw short ? wrong(110, 'invalid compressed point') : wrong(107, 'point is not on curve');
}
function tryKey(f) { try { return f(); } catch { return undefined; } }

const kem = (kind) => ({
  generate() {
    const own = perform(generateRaw(kind));
    return { share: own.pub, finish(c) { let r; try { r = perform(kRaw[kind].decapsulate(own, c)); } catch { /* wrong length */ } if (r === undefined) throw badShare(); return r; } };
  },
  respond(other) {
    let r;
    try { r = perform(kRaw[kind].encapsulate(rawPublicKey(kind, other))); } catch { /* not a key */ }
    if (r === undefined) throw innerError(kAlert.illegalParameter, 'Provider routines', 158, 'invalid key');
    return { share: r.ciphertext, secret: r.sharedKey };
  },
});
/** Two groups at once: `cut` is the length of the first one's share from the client, and from the server. */
const both = (a, b, cut) => ({
  generate() {
    const x = a.generate(), y = b.generate();
    return { share: Buffer.concat([x.share, y.share]), finish(other) { if (other.length <= cut[1]) throw badShare(); return Buffer.concat([x.finish(other.subarray(0, cut[1])), y.finish(other.subarray(cut[1]))]); } };
  },
  respond(other) {
    if (other.length <= cut[0]) throw badPoint();
    const x = a.respond(other.subarray(0, cut[0])), y = b.respond(other.subarray(cut[0]));
    return { share: Buffer.concat([x.share, y.share]), secret: Buffer.concat([x.secret, y.secret]) };
  },
});

// ---- finite fields

/** e * 2^bits */
function eTimes(bits) {
  let sum = 0n, term = 1n << BigInt(bits + 32);
  for (let n = 1n; term !== 0n; n++) { sum += term; term /= n; }
  return sum >> 32n;
}
/** The primes of RFC 7919: 2^n - 2^(n-64) + (floor(2^(n-130) * e) + c) * 2^64 - 1; and how long private keys are. */
const kFields = { __proto__: null, 2048: [560316, 225], 3072: [2625351, 275], 4096: [5736041, 325], 6144: [15705020, 375], 8192: [10965728, 400] };
const fields = { __proto__: null };
function fieldPrime(bits) {
  const N = BigInt(bits);
  return fields[bits] ??= fromBigInt((1n << N) - (1n << (N - 64n)) + ((eTimes(bits - 130) + BigInt(kFields[bits][0])) << 64n) - 1n);
}
const power = (g, x, p) => Buffer.from(sys.cryptoBn(0, g, x, p));
const kTwo = Buffer.from([2]);
/** Diffie-Hellman with any prime: `secret` keeps leading zeros in TLS 1.3 only. */
function dhPair(p, g, privateBits) {
  const size = Math.ceil(bitLength(p) / 8), x = privateBits === undefined ? undefined : random(Math.ceil(privateBits / 8));
  const own = x ?? require('internal/crypto/dh').randomPrivate(p);
  return {
    share: fit(trim(power(g, own, p)), size),
    finish(other) {
      const y = trim(other), last = Buffer.from(trim(p));
      last[last.length - 1] -= 1; // a prime is odd
      // 0, 1 and p - 1 fix the result
      if ((y.length === 1 && y[0] < 2) || y.length > last.length || (y.length === last.length && y.compare(last) >= 0)) throw new SslError(kAlert.illegalParameter, 102, 'bad dh value');
      return fit(trim(power(y, own, p)), size);
    },
  };
}
const field = (bits) => ({
  bits,
  get p() { return fieldPrime(bits); },
  generate() { return dhPair(fieldPrime(bits), kTwo, kFields[bits][1]); },
  respond(other) { if (other.length !== bits / 8) throw badPoint(); const own = this.generate(); return { share: own.share, secret: own.finish(other) }; },
});

const x25519 = curve('x25519'), p256 = curve('ec', 'prime256v1'), p384 = curve('ec', 'secp384r1');
const lazyKem = (kind) => { let k; const get = () => (k ??= kem(kind)); return { generate: () => get().generate(), respond: (o) => get().respond(o) }; };
const kem768 = lazyKem('ml-kem-768'), kem1024 = lazyKem('ml-kem-1024');
/** The curves of RFC 8422 and 7027 that are only used when they are asked for, up to TLS 1.2. */
const oldCurve = ([id, name, names]) => ({ id, name, names, kind: 'ec', old: true, get bits() { return bitLength(findCurve(name).params[4]); }, ...curve('ec', name) });
/** id, the name Node shows, other names, and whether only TLS 1.3 has it (`new`) or only what is older (`old`); `bits` as getEphemeralKeyInfo() gives them. */
const kGroups = [
  { id: 0x11ec, name: 'X25519MLKEM768', new: true, strength: 192, ...both(kem768, x25519, [1184, 1088]) },
  { id: 29, name: 'X25519', kind: 'x25519', bits: 253, strength: 128, ...x25519 },
  { id: 23, name: 'prime256v1', names: ['P-256', 'secp256r1'], kind: 'ec', bits: 256, ...p256 },
  { id: 30, name: 'X448', kind: 'x448', bits: 448, strength: 224, ...curve('x448') },
  { id: 24, name: 'secp384r1', names: ['P-384'], kind: 'ec', bits: 384, ...p384 },
  { id: 25, name: 'secp521r1', names: ['P-521'], kind: 'ec', bits: 521, ...curve('ec', 'secp521r1') },
  ...[2048, 3072, 4096, 6144, 8192].map((n, i) => Object.assign(field(n), { id: 0x100 + i, name: `ffdhe${n}`, new: true, field: true, strength: [112, 128, 128, 128, 192][i] })),
  { id: 0x200, name: 'MLKEM512', new: true, strength: 128, ...lazyKem('ml-kem-512') },
  { id: 0x201, name: 'MLKEM768', new: true, strength: 192, ...kem768 },
  { id: 0x202, name: 'MLKEM1024', new: true, strength: 256, ...kem1024 },
  { id: 0x11eb, name: 'SecP256r1MLKEM768', new: true, strength: 192, ...both(p256, kem768, [65, 65]) },
  { id: 0x11ed, name: 'SecP384r1MLKEM1024', new: true, strength: 256, ...both(p384, kem1024, [97, 97]) },
  ...[
    [1, 'sect163k1', ['K-163']], [2, 'sect163r1'], [3, 'sect163r2', ['B-163']], [4, 'sect193r1'], [5, 'sect193r2'], [6, 'sect233k1', ['K-233']], [7, 'sect233r1', ['B-233']], [8, 'sect239k1'],
    [9, 'sect283k1', ['K-283']], [10, 'sect283r1', ['B-283']], [11, 'sect409k1', ['K-409']], [12, 'sect409r1', ['B-409']], [13, 'sect571k1', ['K-571']], [14, 'sect571r1', ['B-571']],
    [15, 'secp160k1'], [16, 'secp160r1'], [17, 'secp160r2'], [18, 'secp192k1'], [19, 'prime192v1', ['P-192', 'secp192r1']], [20, 'secp224k1'], [21, 'secp224r1', ['P-224']], [22, 'secp256k1'],
    [26, 'brainpoolP256r1'], [27, 'brainpoolP384r1'], [28, 'brainpoolP512r1'],
  ].map(oldCurve),
  // TLS 1.3 has the last three again with numbers of their own (RFC 8734)
  ...[256, 384, 512].map((bits, i) => ({ id: 31 + i, name: `brainpoolP${bits}r1`, names: [`brainpoolP${bits}r1tls13`], kind: 'ec', bits, new: true, ...curve('ec', `brainpoolP${bits}r1`) })),
];
const byId = new Map(kGroups.map((g) => [g.id, g]));
const kDefaultGroups = kGroups.slice(0, 8);
/** The groups for which a client sends its half at once. */
const kDefaultShares = kGroups.slice(0, 2);

/** What the standards of TLS call a group; OpenSSL has names of its own for keys. */
const tlsName = (g) => g.names?.find((n) => n.startsWith('sec')) ?? (g.kind?.startsWith('x') ? g.kind : g.name);

/** Whether a group may be used in TLS 1.3, or before it, at a security level. */
const usable = (g, isNew, level) => !(isNew ? g.old : g.new) && (g.strength ?? g.bits >> 1) >= kLevelBits[level];

/** A list like "P-256:X25519", or "auto". */
function parseGroups(text) {
  if (text === 'auto') return { groups: kDefaultGroups, shares: kDefaultShares };
  const groups = [];
  for (let name of text.split(/[:/]/)) {
    const optional = name[0] === '?';
    name = name.replace(/^[?*]+/, '');
    const wanted = name.toLowerCase(), g = kGroups.find((x) => x.name.toLowerCase() === wanted || x.names?.some((n) => n.toLowerCase() === wanted));
    if (g === undefined) { if (optional) continue; throw cryptoError('OPERATION_FAILED', 'Failed to set ECDH curve'); }
    if (!groups.includes(g)) groups.push(g);
  }
  if (groups.length === 0) throw cryptoError('OPERATION_FAILED', 'Failed to set ECDH curve');
  return { groups, shares: undefined }; // the first that can be used
}

module.exports = { byId, kLevelBits, parseGroups, usable, tlsName, dhPair, fieldPrime, kTwo };
