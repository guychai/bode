'use strict';
// The keys behind KeyObject and CryptoKey: plain records of numbers, and the formats they are read from and written to.
const { codes: { ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS, ERR_INVALID_ARG_VALUE, ERR_MISSING_PASSPHRASE } } = require('internal/errors');
const { wrap, nativeError, cryptoError, osslError, osslText, kCanonical, digest, hashInfo, bytesOf, copyOf, fromText } = require('internal/crypto/util');
const { checkShape, kSpki, kPkcs8, readDer, isPadded, trim, seq, int, octets, bits, ctx, kNull, oid, tlv, pemBlocks, toPem, wrongTag, asn1 } = require('internal/crypto/der');
const { kPq, kPqOid } = require('internal/crypto/pq');
const { findCurve, polynomial, curveOfOid, curveOfParams, nameOfJwk } = require('internal/crypto/curves');

const kOid = {
  __proto__: null, rsa: '1.2.840.113549.1.1.1', 'rsa-pss': '1.2.840.113549.1.1.10', dsa: '1.2.840.10040.4.1', ec: '1.2.840.10045.2.1', dh: '1.2.840.113549.1.3.1', dhx: '1.2.840.10046.2.1',
  x25519: '1.3.101.110', x448: '1.3.101.111', ed25519: '1.3.101.112', ed448: '1.3.101.113', ...kPqOid,
};
const kMgf1 = '1.2.840.113549.1.1.8', kPrimeField = '1.2.840.10045.1.1', kBinaryField = '1.2.840.10045.1.2';
const kHashOid = [, '1.2.840.113549.2.5', '1.3.14.3.2.26', '2.16.840.1.101.3.4.2.4', '2.16.840.1.101.3.4.2.1', '2.16.840.1.101.3.4.2.2', '2.16.840.1.101.3.4.2.3', '2.16.840.1.101.3.4.2.5', '2.16.840.1.101.3.4.2.6',
  '2.16.840.1.101.3.4.2.7', '2.16.840.1.101.3.4.2.8', '2.16.840.1.101.3.4.2.9', '2.16.840.1.101.3.4.2.10', '2.16.840.1.101.3.4.2.11', '2.16.840.1.101.3.4.2.12', '1.3.36.3.2.1',
  '1.3.6.1.4.1.1722.12.2.1.16', '1.3.6.1.4.1.1722.12.2.2.8', '1.2.156.10197.1.401'];
/** The keys that are one string of bytes: lengths of public and private part, and the binding's operation for public from private. */
const kRaw = { __proto__: null, x25519: { pub: 32, priv: 32, op: 0, jwk: 'X25519' }, x448: { pub: 56, priv: 56, op: 1, jwk: 'X448' }, ed25519: { pub: 32, priv: 32, op: 2, jwk: 'Ed25519' }, ed448: { pub: 57, priv: 57, op: 3, jwk: 'Ed448' }, ...kPq };
const kOfOid = { __proto__: null }, kOfJwk = { __proto__: null };
for (const k of Object.keys(kOid)) kOfOid[kOid[k]] = k;
for (const k of Object.keys(kRaw)) kOfJwk[kRaw[k].jwk] = k;
const kRsaParts = ['n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi'];
/** What a key says of each prime after the first two: the prime, its exponent and coefficient. */
const kOth = ['r', 'd', 't'];
const kZero = Buffer.alloc(1);
const incompatible = () => nativeError(Error, 'ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS', 'The selected key encoding is incompatible with the key type');
const badData = () => nativeError(TypeError, 'ERR_INVALID_ARG_VALUE', 'Invalid key data');
/** What OpenSSL's decoders say when none of them wanted the input. */
const undecodable = (more = []) => osslError('DECODER', 0x8010C, 'unsupported', [...more, osslText('DECODER', 0x8010C, 'unsupported')]);
const big = (b) => (b.length === 0 ? 0n : BigInt(`0x${b.hexSlice()}`));
/** The longest prime of Diffie-Hellman that OpenSSL works with. Primes come from strangers too. */
const kMostBits = 10000;
const bitLength = (b) => { b = trim(b); return b.length === 0 || b[0] === 0 ? 0 : b.length * 8 - Math.clz32(b[0]) + 24; };
/** as n bytes, with zeros in front */
function fit(b, n) { if (b.length === n) return b; const r = Buffer.alloc(n); b.copy(r, Math.max(n - b.length, 0), Math.max(b.length - n, 0)); return r; }

/** type is 'secret', 'public' or 'private'. A secret key has `data`; the others a `kind` and its numbers as bytes:
 *  n e d p q dp dq qi (and pss: { hash, mgf, salt }); p q g y x (dsa, dh); curve xy d (ec); pub priv (the ones in kRaw). */
class KeyData {
  constructor(type, kind, parts) { this.type = type; this.kind = kind; Object.assign(this, parts); }

  get public() {
    if (this.type === 'public') return this;
    const { type, d, p, q, dp, dq, qi, oth, x, priv, seed, inner, data, ...rest } = this;
    if (this.kind === 'dsa' || this.kind === 'dh') { rest.p = p; rest.q = q; }
    return new KeyData('public', this.kind, rest);
  }
  get bits() { return bitLength(this.n ?? this.p); }
  /** The length of a signature or ciphertext of RSA. */
  get size() { return Math.ceil(bitLength(this.n) / 8); }
  get details() {
    switch (this.kind) {
      case 'rsa': case 'rsa-pss': {
        const r = { modulusLength: this.bits, publicExponent: big(this.e) }, { pss } = this;
        if (pss && pss.salt >= 0) { r.hashAlgorithm = kCanonical[pss.hash]; r.mgf1HashAlgorithm = kCanonical[pss.mgf]; r.saltLength = pss.salt; }
        return r;
      }
      case 'dsa': return { modulusLength: this.bits, divisorLength: bitLength(this.q) };
      case 'ec': return { namedCurve: this.curve };
      default: return {};
    }
  }
  /** Whether both are keys of one pair or the same secret: like OpenSSL this compares public parts. */
  equals(other) {
    if (this.type !== other.type) return false;
    if (this.type === 'secret') return this.data.length === other.data.length && sys.cryptoEqual(this.data, other.data);
    if (this.kind !== other.kind) return false;
    const same = (...names) => names.every((n) => trim(this[n]).equals(trim(other[n])));
    switch (this.kind) {
      case 'rsa': case 'rsa-pss': return same('n', 'e');
      case 'dsa': return same('p', 'q', 'g', 'y');
      case 'dh': return same('p', 'g', 'y');
      case 'ec': case 'sm2': return this.curve === other.curve && this.xy.equals(other.xy);
      default: return this.pub.equals(other.pub);
    }
  }

  // ---- writing

  get algorithm() {
    const id = (params) => seq(oid(this.kind === 'dh' && this.q ? kOid.dhx : kOid[this.curve ? 'ec' : this.kind]), ...(params ? [params] : []));
    switch (this.kind) {
      case 'rsa': return id(kNull);
      case 'rsa-pss': return id(this.pss && pssParams(this.pss));
      case 'dsa': return id(seq(int(this.p), int(this.q), int(this.g)));
      case 'dh': return id(this.q ? seq(int(this.p), int(this.g), int(this.q)) : seq(int(this.p), int(this.g)));
      case 'ec': case 'sm2': return id(this.curveParams());
      default: return id();
    }
  }
  curveParams(sec1 = false) {
    const curve = findCurve(this.curve);
    if (!this.explicit) { if (!curve.oid) throw sec1 ? osslError('EC', 167, 'missing OID') : osslError('PROV', 209, 'missing OID'); return oid(curve.oid); }
    const [p, a, b, g, n] = curve.params, { exponents } = curve;
    const field = exponents ? seq(oid(kBinaryField), exponents.length === 2 ? seq(int(exponents[0]), oid(`${kBinaryField}.3.2`), int(exponents[1])) :
      seq(int(exponents[0]), oid(`${kBinaryField}.3.3`), seq(...exponents.slice(1).reverse().map((e) => int(e))))) : seq(oid(kPrimeField), int(p));
    return seq(int(1), field, seq(octets(a), octets(b), ...(curve.seed.length && !this.seedless ? [bits(curve.seed)] : [])), octets(this.point(false, g)), int(n), int(curve.cofactor));
  }
  /** A point as one string: 4 x y, or 2 or 3 and x. */
  point(compressed = this.compressed, xy = this.xy) {
    const n = xy.length / 2;
    return compressed ? Buffer.concat([Buffer.from([2 + (findCurve(this.curve).isOdd(xy) ? 1 : 0)]), xy.subarray(0, n)]) : Buffer.concat([Buffer.from([4]), xy]);
  }
  get publicBytes() {
    switch (this.kind) {
      case 'rsa': case 'rsa-pss': return seq(int(this.n), int(this.e));
      case 'dsa': case 'dh': return int(this.y);
      case 'ec': case 'sm2': return this.point();
      default: return this.pub;
    }
  }
  get privateBytes() {
    switch (this.kind) {
      case 'rsa': case 'rsa-pss': return seq(int(this.oth ? 1 : 0), ...kRsaParts.map((k) => int(this[k])), ...(this.oth ? [seq(...this.oth.map((o) => seq(...kOth.map((k) => int(o[k])))))] : []));
      case 'dsa': case 'dh': return int(this.x);
      case 'ec': case 'sm2': return this.sec1(false);
      default: return this.inner ?? octets(this.priv);
    }
  }
  sec1(params = true) { return seq(int(1), octets(this.d), ...(params ? [ctx(0, this.curveParams(true))] : []), ctx(1, bits(this.point()))); }
  /** SPKI as i2d_RSA_PUBKEY() has it: a key for PSS goes under the name of plain RSA, but with its parameters. */
  rsaPubkey() { return this.kind === 'rsa' ? this.spki() : seq(seq(oid(kOid.rsa), ...(this.pss ? [pssParams(this.pss, (id) => seq(oid(kHashOid[id])))] : [])), bits(this.publicBytes)); }
  spki() { return seq(this.algorithm, bits(this.publicBytes)); }
  pkcs8() { return seq(int(0), this.algorithm, octets(this.privateBytes)); }

  /** As DER or PEM; type is 'pkcs1', 'spki', 'pkcs8' or 'sec1'. */
  export(format, type, cipher = undefined, passphrase = undefined) {
    if (this.type === 'secret') return Buffer.from(this.data);
    if (this.kind === 'sm2' && type !== 'spki' && type !== 'pkcs8') throw new Error(`Failed to encode ${this.type} key`);
    let der, label;
    if (this.type === 'public') {
      if (type === 'pkcs1') { der = this.publicBytes; label = 'RSA PUBLIC KEY'; } else { der = this.spki(); label = 'PUBLIC KEY'; }
    } else if (type === 'pkcs8') {
      der = this.pkcs8(); label = 'PRIVATE KEY';
      if (cipher != null) { der = encryptPkcs8(der, cipher, passphrase); label = 'ENCRYPTED PRIVATE KEY'; }
    } else {
      if (type === 'pkcs1') { der = this.privateBytes; label = 'RSA PRIVATE KEY'; } else { der = this.sec1(); label = 'EC PRIVATE KEY'; }
      if (cipher != null) return encryptPem(label, der, cipher, passphrase);
    }
    return format === 'der' ? der : toPem(label, der);
  }
  /** Without a prototype, whose setters could otherwise take the members. */
  jwk() {
    const u = (b) => b.base64urlSlice(), number = (b) => (b.length === 1 && b[0] === 0 ? '' : u(b));
    if (this.type === 'secret') return { kty: 'oct', k: u(this.data) };
    const secret = this.type === 'private';
    switch (this.kind) {
      case 'rsa': {
        const r = { __proto__: null, kty: 'RSA' };
        for (const k of secret ? kRsaParts : ['n', 'e']) r[k] = number(this[k]);
        if (secret && this.oth) r.oth = this.oth.map((o) => ({ r: u(o.r), d: u(o.d), t: u(o.t) }));
        return r;
      }
      case 'ec': {
        const crv = nameOfJwk[this.curve], n = this.xy.length / 2;
        if (crv === undefined) throw cryptoError('JWK_UNSUPPORTED_CURVE', `Unsupported JWK EC curve: ${this.curve}.`);
        const r = { __proto__: null, kty: 'EC', x: u(this.xy.subarray(0, n)), y: u(this.xy.subarray(n)), crv };
        if (secret) r.d = u(this.d);
        return r;
      }
      default: {
        const raw = kRaw[this.kind];
        if (raw === undefined) throw cryptoError('JWK_UNSUPPORTED_KEY_TYPE');
        if (raw.akp) { const r = { __proto__: null, kty: 'AKP', alg: raw.jwk, pub: u(this.pub) }; if (secret) r.priv = u(raw.seed ? this.needSeed() : this.priv); return r; }
        const r = { __proto__: null, kty: 'OKP', crv: raw.jwk, x: u(this.pub) };
        if (secret) r.d = u(this.priv);
        return r;
      }
    }
  }
  rawPublic(compressed = false) {
    if (this.kind === 'ec') return this.point(compressed);
    if (!kRaw[this.kind]) throw incompatible();
    return Buffer.from(this.pub);
  }
  rawPrivate() {
    if (this.kind === 'ec') return Buffer.from(this.d);
    if (!kRaw[this.kind] || kRaw[this.kind].seed) throw incompatible();
    return Buffer.from(this.priv);
  }
  rawSeed() { if (!kRaw[this.kind]?.seed) throw incompatible(); if (!this.seed) throw nativeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Failed to get raw seed'); return Buffer.from(this.seed); }
  needSeed() { if (!this.seed) throw nativeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'key does not have an available seed'); return this.seed; }
}

// ---- parameters

const hashId = (alg) => { const k = alg.seq(1, 2), id = kHashOid.indexOf(k[0].oid()); if (id < 0) throw undecodable(); return id; };
const hashAlg = (id) => seq(oid(kHashOid[id]), kNull);
function readPss(params) {
  const r = { hash: 2, mgf: 2, salt: 20 };
  let before = 0;
  for (const k of params.seq()) {
    const v = k.only();
    if (k.tag <= before) throw wrongTag();
    before = k.tag;
    if (k.tag === 0xa0) r.hash = hashId(v);
    else if (k.tag === 0xa1) { const m = v.seq(2); if (m[0].oid() !== kMgf1) throw undecodable(); r.mgf = hashId(m[1]); } else if (k.tag === 0xa2) {
      // OpenSSL takes a key with a length that makes no sense for one without parameters; here it can do nothing
      const { body } = v.is(2);
      if (body[0] & 0x80 || body.length > 4) { r.salt = -1; r.raw = params.raw; } else r.salt = v.num();
    }
    else if (k.tag !== 0xa3 || v.num() !== 1) throw wrongTag();
  }
  return r;
}
const pssParams = ({ hash, mgf, salt, raw }, alg = hashAlg) => raw ?? seq(...(hash === 2 ? [] : [ctx(0, alg(hash))]), ...(mgf === 2 ? [] : [ctx(1, seq(oid(kMgf1), alg(mgf)))]), ...(salt === 20 ? [] : [ctx(2, int(salt))]));
/** A version that is not looked at, but is a number. */
const minimal = (d) => { if (d.is(2).body.length > 0 && isPadded(d.body)) throw asn1(221, 'illegal padding'); };
const numberBytes = (n) => { const b = Buffer.alloc(6); b.writeUIntBE(n, 0, 6); return b; };
/** ECParameters: a name, or everything spelled out for a curve we know. */
function readCurve(d) {
  let curve, seedless = false;
  if (d.tag === 6) curve = curveOfOid(d.oid());
  else {
    const k = d.seq(5, 6), field = k[1].seq(2), [a, b, seed] = k[2].seq(2, 3), cofactor = k[5]?.int(), type = field[0].oid();
    seedless = seed === undefined;
    if (seed?.bits().length === 0) throw asn1(220, 'invalid bit string bits left');
    minimal(k[0]);
    let p, size;
    if (type === kPrimeField) { p = field[1].int(); size = p.length; } else if (type === kBinaryField) {
      const [m, basis, rest] = field[1].seq(3), form = basis.oid();
      const exponents = [m, ...(form === `${kBinaryField}.3.2` ? [rest] : form === `${kBinaryField}.3.3` ? rest.seq(3) : [])].map((e) => e.num());
      if (exponents.length > 1 && exponents.every((e) => e > 0 && e <= 571)) { p = polynomial(exponents); size = (exponents[0] + 7) >> 3; }
    }
    if (p !== undefined) {
      const same = curveOfParams([p, fit(a.octets(), size), fit(b.octets(), size), undefined, k[4].int()]);
      // the cofactor may be missing or 0, but not wrong
      const known = same !== undefined && (cofactor === undefined || cofactor.every((x) => x === 0) || cofactor.equals(trim(numberBytes(same.cofactor))));
      if (known && readPoint(same, k[3].octets())?.equals(same.params[3])) curve = same;
    }
  }
  if (curve === undefined) throw osslError('EC', 129, 'unknown group', [osslText('EC', 129, 'unknown group')]);
  // a key of this curve is one for ECDSA and ECDH when it is made, and one for SM2 when it is read
  return { kind: curve.name === 'SM2' ? 'sm2' : 'ec', curve: curve.name, explicit: d.tag !== 6, seedless };
}

// ---- making keys from their parts; every point and length is checked

/** The coordinates of an encoded point, or undefined. */
function readPoint(curve, b) {
  const n = curve.size, [form] = b;
  if ((form === 2 || form === 3) && b.length === n + 1) { const r = curve.run(5, b.subarray(1), form & 1); return typeof r === 'number' ? undefined : wrap(r); }
  if ((form === 4 || form === 6 || form === 7) && b.length === 2 * n + 1) {
    const xy = copyOf(b.subarray(1));
    return curve.run(6, xy) === true && (form === 4 || curve.isOdd(xy) === ((form & 1) === 1)) ? xy : undefined;
  }
  return undefined;
}
function ecPublic(name, point, more = {}) {
  const curve = findCurve(name), xy = readPoint(curve, point);
  if (xy === undefined) return undefined;
  return new KeyData('public', 'ec', { curve: curve.name, xy, compressed: point[0] === 2 || point[0] === 3, ...more });
}
/** d as the curve wants it, or undefined when it is not from 1 to below the order. */
function ecScalar(curve, d) {
  d = trim(d);
  if (d.length > curve.qsize) return undefined;
  d = copyOf(fit(d, curve.qsize));
  return curve.run(7, d) === true ? d : undefined;
}
function ecPrivate(name, d, point = undefined, more = {}) {
  const curve = findCurve(name);
  d = ecScalar(curve, d);
  if (d === undefined) return undefined;
  const xy = point === undefined ? wrap(curve.run(1, d)) : readPoint(curve, point);
  if (xy === undefined) return undefined;
  return new KeyData('private', 'ec', { curve: curve.name, xy, d, compressed: point !== undefined && point[0] < 4, ...more });
}
function rawPublicKey(kind, b) { return b.length === kRaw[kind].pub && kRaw[kind].checkPublic?.(b) !== false ? new KeyData('public', kind, { pub: copyOf(b) }) : undefined; }
function rawPrivateKey(kind, b) {
  const { priv, op, fromPrivate } = kRaw[kind];
  if (fromPrivate) return fromPrivate(kind, b);
  if (b.length !== priv) return undefined;
  b = copyOf(b);
  return new KeyData('private', kind, { priv: b, pub: wrap(op < 2 ? sys.cryptoEd(op, b, '') : sys.cryptoEd(op, b)) });
}
const need = (key) => { if (key === undefined) throw undecodable(); return key; };

// ---- reading DER

const owned = (b) => copyOf(b);
function rsaPublic(d, kind = 'rsa', pss = undefined) { const [n, e] = d.seq(2); return new KeyData('public', kind, { n: owned(n.big()), e: owned(e.big()), ...(kind === 'rsa-pss' && { pss }) }); }
function rsaPrivate(d, kind = 'rsa', pss = undefined) {
  const k = d.seq(9, 10);
  // version 1 is a key of more than two primes
  const more = k[0].num();
  if (more > 1 || (more === 1) !== (k.length === 10)) throw undecodable();
  const parts = {};
  kRsaParts.forEach((name, i) => { parts[name] = owned(k[i + 1].big()); });
  // (as in OpenSSL, which leaves all else to those who ask whether the key is sound)
  if (bitLength(parts.d) > bitLength(parts.n)) throw undecodable();
  if (more) parts.oth = k[9].seq(1, Infinity).map((o) => { const [r, d, t] = o.seq(3).map((x) => owned(x.big())); return { r, d, t }; });
  return new KeyData('private', kind, { ...parts, ...(kind === 'rsa-pss' && { pss }) });
}
function readSec1(d, params = undefined) {
  const k = d.seq(2, 4);
  minimal(k[0]); // the version, which OpenSSL does not look at
  let point, at = 2;
  if (k[at]?.tag === 0xa0) { const inner = readCurve(k[at++].only()); params ??= inner; }
  if (k[at]?.tag === 0xa1) point = k[at++].only().bits();
  if (at < k.length) throw asn1(149, 'sequence length mismatch');
  if (params === undefined) throw undecodable();
  return need(ecPrivate(params.curve, k[1].octets(), point, { explicit: params.explicit, seedless: params.seedless, kind: params.kind }));
}
function readAlgorithm(d) {
  const [id, params] = d.seq(1, 2), o = id.oid();
  let kind = kOfOid[o];
  if (kind === undefined) throw undecodable();
  if (kind === 'dhx') kind = 'dh';
  if (kind === 'rsa') return { kind };
  if (kind === 'rsa-pss') return { kind, pss: params === undefined ? undefined : readPss(params) };
  if (kind === 'ec') { if (params === undefined) throw undecodable(); return readCurve(params); }
  if (kind === 'dsa') { const [p, q, g] = params.seq(3).map((x) => owned(x.big())); return { kind, p, q, g }; }
  if (kind === 'dh') {
    // (PKCS #3 may say how long private keys are; X9.42 has q, and may have more, by which p was made)
    if (o !== kOid.dhx) { const [p, g] = params.seq(2, 3).map((x, i) => (i < 2 ? owned(x.big()) : x.int())); return { kind, p, g }; }
    const [p, g, q] = params.seq(3, 5).slice(0, 3).map((x) => owned(x.big()));
    return { kind, p, g, q };
  }
  if (params !== undefined) throw undecodable();
  return { kind };
}
function readSpki(d) {
  const [a, b] = d.seq(2), { kind, ...params } = readAlgorithm(a), body = b.whole();
  switch (kind) {
    case 'rsa': case 'rsa-pss': return rsaPublic(readDer(body), kind, params.pss);
    case 'dsa': case 'dh': return new KeyData('public', kind, { ...params, y: owned(readDer(body).int()) });
    case 'ec': case 'sm2': return need(ecPublic(params.curve, body, { explicit: params.explicit, seedless: params.seedless, kind }));
    default: return need(rawPublicKey(kind, body));
  }
}
function readPkcs8(d) {
  // behind the key there may be attributes and the public key
  const k = d.seq(3, 5);
  if (k[0].num() > 1 || k.slice(3).some((x, i, more) => (x.tag & 0xdf) !== 0x81 && ((x.tag & 0xdf) !== 0x80 || i > 0))) throw undecodable();
  const { kind, ...params } = readAlgorithm(k[1]), body = k[2].octets(), inner = kRaw[kind]?.fromPrivate ? undefined : readDer(body);
  switch (kind) {
    case 'rsa': case 'rsa-pss': return rsaPrivate(inner, kind, params.pss);
    case 'dsa': case 'dh': { const x = owned(inner.int()); if (!(params.p.at(-1) & 1)) throw undecodable(); return new KeyData('private', kind, { ...params, x, y: trim(wrap(sys.cryptoBn(0, params.g, x, params.p))) }); }
    case 'ec': case 'sm2': return readSec1(inner, { kind, ...params });
    default:
      if (inner !== undefined && kRaw[kind].read && inner.raw.length !== body.length) throw undecodable();
      return need(kRaw[kind].read ? kRaw[kind].read(kind, inner, body) : rawPrivateKey(kind, inner.octets()));
  }
}

// ---- encryption of private keys

const cipherOf = (...args) => new (require('internal/crypto/cipher').CipherHandle)(...args);
const findCipher = (name) => require('internal/crypto/cipher').findCipher(name);
const kCipherOid = { __proto__: null, 'des-ede3-cbc': '1.2.840.113549.3.7' };
[128, 192, 256].forEach((n, i) => ['ecb', 'cbc', 'ofb', 'cfb'].forEach((m, j) => { kCipherOid[`aes-${n}-${m}`] = `2.16.840.1.101.3.4.1.${20 * i + j + 1}`; }));
/** Modes that password-based encryption does not take. */
const kWithoutPbe = ['gcm', 'ccm', 'xts'];
const kPrf = { __proto__: null, '1.2.840.113549.2.7': 2, '1.2.840.113549.2.8': 3, '1.2.840.113549.2.9': 4, '1.2.840.113549.2.10': 5, '1.2.840.113549.2.11': 6, '1.2.840.113549.2.12': 7, '1.2.840.113549.2.13': 8 };
const kPbes2 = '1.2.840.113549.1.5.13', kPbkdf2 = '1.2.840.113549.1.5.12', kScrypt = '1.3.6.1.4.1.11591.4.11', kPbe3Des = '1.2.840.113549.1.12.1.3', kPbe2Des = '1.2.840.113549.1.12.1.4';
const random = (n) => { const b = Buffer.alloc(n); if (sys.cryptoRandom(b, 0, n) !== 0) throw cryptoError('OPERATION_FAILED'); return b; };
const run = (h, data) => { const a = h.update(data); return Buffer.concat([a, h.final()]); };
const badDecrypt = (where) => osslError('PROV', 100, 'bad decrypt', [where, osslText('PROV', 100, 'bad decrypt')]);

function encryptPkcs8(der, cipher, passphrase) {
  const info = findCipher(cipher);
  if (info === undefined) throw cryptoError('UNKNOWN_CIPHER');
  const id = kCipherOid[info.name] ?? (kWithoutPbe.includes(info.modeName) ? undefined : info.oid);
  if (id === undefined) throw ['gcm', 'ccm'].includes(info.modeName) && info.kind !== 4 ? osslError('EVP', 122, 'cipher parameter error') : osslError('ASN1', 108, 'cipher has no object identifier');
  const salt = random(16), iv = random(info.ivLength), key = wrap(sys.cryptoDerive(0, 4, bytesOf(passphrase), salt, 2048, info.keyLength));
  const body = run(cipherOf(true, info.name, key, info.ivLength ? iv : null), der);
  return seq(seq(oid(kPbes2), seq(seq(oid(kPbkdf2), seq(octets(salt), int(2048), seq(oid('1.2.840.113549.2.9'), kNull))), seq(oid(id), octets(iv)))), octets(body));
}
/** The key derivation of PKCS#12 (RFC 7292, appendix B): id is 1 for keys, 2 for ivs, 3 for MACs. The password is text, or undefined for none, which is not the same as an empty one. */
function pkcs12Kdf(hash, password, salt, rounds, id, n) {
  const { length: u, block: v } = hashInfo(hash), fill = (b) => { const r = Buffer.alloc(b.length === 0 ? 0 : v * Math.ceil(b.length / v)); for (let i = 0; i < r.length; i++) r[i] = b[i % b.length]; return r; };
  const text = Buffer.alloc(password === undefined ? 0 : 2 * password.length + 2), D = Buffer.alloc(v, id);
  for (let i = 0; i < password?.length; i++) text.writeUInt16BE(password.charCodeAt(i), 2 * i);
  const I = Buffer.concat([fill(salt), fill(text)]), out = [];
  for (let got = 0; got < n; got += u) {
    let a = Buffer.concat([D, I]);
    for (let r = 0; r < rounds; r++) a = digest(hash, a);
    out.push(a);
    const B = big(fill(a).subarray(0, v)) + 1n, mod = 1n << BigInt(8 * v);
    for (let j = 0; j < I.length; j += v) Buffer.from(((big(I.subarray(j, j + v)) + B) % mod).toString(16).padStart(2 * v, '0'), 'hex').copy(I, j);
  }
  return Buffer.concat(out).subarray(0, n);
}
/** How often a password is hashed: as often as OpenSSL would, since the number may be of a stranger. */
function roundsOf(x) {
  const n = x.int().length > 6 ? 0 : x.num();
  // (it takes the lowest 32 bits for the number)
  if ((n | 0) < 0) throw osslError('CRYPTO', 125, 'param unsigned integer negative value unsupported');
  if (n < 1 || n > 0x7fffffff) throw osslError('PROV', 123, 'invalid iteration count');
  return n;
}
/** Opens what an AlgorithmIdentifier of password-based encryption closed. */
function pbeDecrypt(algorithm, data, passphrase) {
  const [id, params] = algorithm.seq(2), scheme = id.oid(), pass = passphrase && bytesOf(passphrase);
  let name, key, iv;
  if (scheme === kPbes2) {
    const [kdf, enc] = params.seq(2), [kdfId, kp] = kdf.seq(2), [encId, ivd] = enc.seq(2), encOid = encId.oid();
    name = Object.keys(kCipherOid).find((k) => kCipherOid[k] === encOid) ?? [findCipher(encOid)].find((c) => c?.oid !== undefined && !kWithoutPbe.includes(c.modeName))?.name;
    if (name === undefined) throw osslError('EVP', 0x8010C, 'unsupported');
    const { keyLength } = findCipher(name), k = kp.seq(2, 5);
    if (kdfId.oid() === kPbkdf2) {
      const prf = k.find((x, i) => i > 1 && x.tag === 0x30), hash = prf === undefined ? 2 : kPrf[prf.kids[0].oid()];
      if (hash === undefined) throw osslError('EVP', 0x8010C, 'unsupported');
      key = sys.cryptoDerive(0, hash, pass ?? Buffer.alloc(0), k[0].octets(), roundsOf(k[1]), keyLength);
    } else if (kdfId.oid() === kScrypt) {
      const [N, r, p] = k.slice(1, 4).map((x) => (x.int().length > 6 ? Infinity : x.num()));
      if (r < 1 || p < 1 || N < 2 || Math.log2(N) % 1 > 0) throw osslError('EVP', 171, 'illegal scrypt parameters');
      if (128 * r * (N + p + 2) > 32 << 20) throw osslError('EVP', 172, 'memory limit exceeded');
      key = bytesOf(require('internal/crypto/kdf').scryptSync(pass ?? '', k[0].octets(), keyLength, { N, r, p, maxmem: 64 << 20 }));
    } else throw osslError('EVP', 0x8010C, 'unsupported');
    iv = ivd.octets();
  } else if (scheme === kPbe3Des || scheme === kPbe2Des) {
    const [salt, rounds] = params.seq(2), text = pass?.toString('utf8'), n = roundsOf(rounds);
    name = scheme === kPbe3Des ? 'des-ede3-cbc' : 'des-ede-cbc';
    key = pkcs12Kdf(2, text, salt.octets(), n, 1, scheme === kPbe3Des ? 24 : 16);
    iv = pkcs12Kdf(2, text, salt.octets(), n, 2, 8);
  } else throw osslError('EVP', 0x8010C, 'unsupported');
  try { return run(cipherOf(false, name, bytesOf(key), iv), data); } catch { throw badDecrypt(osslText('PKCS12', 116, 'pkcs12 cipherfinal error')); }
}
/** The key for "Proc-Type: 4,ENCRYPTED": MD5 over and over, as OpenSSL always did it. */
function bytesToKey(pass, salt, n) {
  let last = Buffer.alloc(0), out = last;
  while (out.length < n) { last = digest(1, Buffer.concat([last, pass, salt])); out = Buffer.concat([out, last]); }
  return out.subarray(0, n);
}
function encryptPem(label, der, cipher, passphrase) {
  const info = findCipher(cipher);
  if (info === undefined) throw cryptoError('UNKNOWN_CIPHER');
  if (info.ivLength < 8 || !['cbc', 'cfb', 'ofb', 'ctr'].includes(info.modeName)) throw osslError('PEM', 113, 'unsupported cipher');
  const iv = random(info.ivLength), key = bytesToKey(bytesOf(passphrase), iv.subarray(0, 8), info.keyLength);
  return toPem(label, run(cipherOf(true, info.name, key, iv), der), `Proc-Type: 4,ENCRYPTED\nDEK-Info: ${info.name.toUpperCase()},${iv.toString('hex').toUpperCase()}\n\n`);
}
function decryptPem({ headers, der }, passphrase) {
  const [name, hex = ''] = (headers['DEK-Info'] ?? '').split(','), info = findCipher(name.trim().toLowerCase()), iv = Buffer.from(hex.trim(), 'hex');
  if (info === undefined || iv.length !== info.ivLength || iv.length < 8) throw undecodable();
  if (passphrase == null || passphrase.byteLength > 1024) throw interrupted();
  try { return run(cipherOf(false, info.name, bytesToKey(bytesOf(passphrase), iv.subarray(0, 8), info.keyLength), iv), der); } catch { throw badDecrypt(osslText('PEM', 101, 'bad decrypt')); }
}
/** What reading an encrypted PEM key without its passphrase gives. */
const interrupted = () => osslError('CRYPTO', 0x80109, 'interrupted or cancelled', [osslText('PEM', 104, 'bad password read'), osslText('CRYPTO', 0x80109, 'interrupted or cancelled')]);

// ---- reading keys in any format

const kPrivateLabels = ['PRIVATE KEY', 'ENCRYPTED PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY', 'DSA PRIVATE KEY'], kPublicLabels = ['PUBLIC KEY', 'RSA PUBLIC KEY', 'CERTIFICATE', 'X509 CERTIFICATE', 'TRUSTED CERTIFICATE'];
/** Runs f; when the bytes make no sense to it the error is OpenSSL's for that. */
function decode(f) {
  try { return f(); } catch (e) {
    if (e.library !== 'asn1 encoding routines') throw e;
    throw undecodable(e.opensslErrorStack);
  }
}
/** The stack of errors for bytes that do not have a shape; empty if they have it. */
function shapeErrors(der, shape, least) { try { checkShape(der, shape, least); return []; } catch (e) { return e.opensslErrorStack; } }
/** Reads PKCS#8. OpenSSL's errors tell which of its parsers gave up: that of the outer shape, which alone is the error itself for DER, that of the algorithm, or that of the key. */
function decodePkcs8(der, isPem) {
  try { return readPkcs8(readDer(der)); } catch (e) {
    if (e.library === undefined) throw e;
    const outer = shapeErrors(der, kPkcs8, 3);
    if (outer.length > 0) {
      if (isPem) throw undecodable(outer);
      checkShape(der, kPkcs8, 3);
    }
    const [version, algorithm, body] = readDer(der).seq(3, 5), kind = kOfOid[algorithm.kids[0].oid()];
    if (version.body.length > 1 || version.body[0] > 1) throw isPem ? undecodable([osslText('ASN1', 100, 'aux error')]) : asn1(100, 'aux error');
    switch (kind) {
      case undefined: throw undecodable([osslText('EVP', 118, 'unsupported private key algorithm'), osslText('EVP', 156, 'unsupported algorithm')]);
      case 'rsa': case 'rsa-pss': throw undecodable([osslText('EVP', 145, 'private key decode error'), osslText('RSA', 0x80004, 'RSA lib'), ...shapeErrors(body.body, kRsaShape, 9)]);
      case 'ec': throw undecodable(e.library === 'elliptic curve routines' ? e.opensslErrorStack : [osslText('EC', 142, 'decode error'), ...shapeErrors(body.body, kEcShape, 2)]);
      default: throw undecodable();
    }
  }
}
const kRsaShape = [...Array(9).fill('int'), 'any'], kEcShape = ['int', 'octets', [0], [1]];
const readDsa = (d) => { const k = d.seq(6).map((x) => owned(x.big())); return new KeyData('private', 'dsa', { p: k[1], q: k[2], g: k[3], y: k[4], x: k[5] }); };
function fromPem(data, passphrase, wantPrivate) {
  for (const block of pemBlocks(data, wantPrivate ? kPrivateLabels : [...kPublicLabels, ...kPrivateLabels])) {
    const { label } = block;
    let { der } = block;
    if (label === 'ENCRYPTED PRIVATE KEY') {
      const [algorithm, body] = decode(() => readDer(der).seq(2));
      if (passphrase == null || passphrase.byteLength > 1024) throw interrupted();
      der = pbeDecrypt(algorithm, body.octets(), passphrase);
    } else if (block.headers['Proc-Type']?.includes('ENCRYPTED')) der = decryptPem(block, passphrase);
    if (label === 'PRIVATE KEY' || label === 'ENCRYPTED PRIVATE KEY') return decodePkcs8(der, true);
    if (label === 'PUBLIC KEY') { try { return readSpki(readDer(der)); } catch (e) { throw e.library === undefined ? e : undecodable(); } }
    return decode(() => {
      const d = readDer(der);
      switch (label) {
        case 'RSA PUBLIC KEY': return rsaPublic(d);
        case 'RSA PRIVATE KEY': return rsaPrivate(d);
        case 'EC PRIVATE KEY': return readSec1(d);
        case 'DSA PRIVATE KEY': return readDsa(d);
        default: return certificateKey(d);
      }
    });
  }
  throw undecodable();
}
/** The public key in a certificate: after the version, serial number, algorithm, issuer, times and subject. */
function certificateKey(cert) { const tbs = cert.seq(3)[0].seq(6, 10), at = tbs[0].tag === 0xa0 ? 6 : 5; return readSpki(tbs[at]); }
/** A private key in DER is told apart by what is in it, whatever the caller said it is. */
function privateFromDer(data, type, passphrase) {
  if (data.length === 0) throw new Error('Failed to read private key');
  const d = readDer(data);
  let k;
  try { k = d.seq(); } catch (e) { if (type === 'pkcs8') return decodePkcs8(data, false); throw e; }
  if (k.length === 2 && k[0].tag === 0x30 && k[1].tag === 4) {
    if (passphrase == null) throw new ERR_MISSING_PASSPHRASE('Passphrase required for encrypted key');
    return decode(() => readPkcs8(readDer(pbeDecrypt(k[0], k[1].octets(), passphrase))));
  }
  if (type === 'pkcs8') return decodePkcs8(data, false);
  return decode(() => {
    if (k.length > 1 && k[1].tag === 0x30) return readPkcs8(d);
    if (k.length > 1 && k[1].tag === 4) return readSec1(d);
    return k.length === 6 ? readDsa(d) : rsaPrivate(d);
  });
}
/** RSAPublicKey as OpenSSL's older decoder has it: open-ended lengths and empty numbers pass. */
function looseRsaPublic(data) {
  const k = readDer(data, 0, true).seq(2);
  const [n, e] = k.map((x) => (x.is(2).body.length === 0 ? Buffer.alloc(1) : owned(x.big())));
  return new KeyData('public', 'rsa', { n, e });
}
function publicFromDer(data, type) {
  try {
    if (type === 'pkcs1') return looseRsaPublic(data);
    const d = readDer(data);
    return d.seq(2, 3)[0].seq(1, Infinity)[0].tag === 6 ? readSpki(d) : certificateKey(d);
  } catch {
    // what is no certificate either is judged as a public key, and what is wrong inside of that is only "decode error"
    let r = type === 'pkcs1' ? undecodable() : osslError('EVP', 114, 'decode error', [osslText('EVP', 114, 'decode error')]);
    if (type !== 'pkcs1') try { checkShape(data, kSpki); } catch (e) { r = e; }
    r.message = 'Failed to read asymmetric key';
    throw r;
  }
}
const invalidJwk = (message) => cryptoError('INVALID_JWK', message);
function fromJwk(jwk, wantPrivate) {
  const { kty } = jwk;
  if (typeof kty !== 'string') throw invalidJwk();
  const bytes = (k, bad) => { const v = jwk[k]; if (typeof v !== 'string') throw invalidJwk(bad); return fromText(v, 'base64url'); };
  const secret = wantPrivate !== false && jwk.d !== undefined || (wantPrivate && jwk.priv !== undefined);
  const lacking = () => { if (wantPrivate && !secret) throw invalidJwk('JWK does not contain private key material'); };
  switch (kty) {
    case 'RSA': {
      const bad = 'Invalid JWK RSA key', parts = {};
      for (const k of ['n', 'e']) parts[k] = trim(bytes(k, bad));
      lacking();
      if (jwk.d === undefined) return new KeyData('public', 'rsa', parts);
      for (const k of kRsaParts.slice(2)) parts[k] = trim(bytes(k, bad));
      const { oth } = jwk;
      if (oth !== undefined) {
        if (!Array.isArray(oth) || oth.length === 0) throw invalidJwk(bad);
        parts.oth = oth.map((o) => { const r = {}; for (const k of kOth) { if (typeof o?.[k] !== 'string') throw invalidJwk(bad); r[k] = trim(Buffer.from(o[k], 'base64url')); } return r; });
      }
      if ((parts.oth ?? []).reduce((a, o) => a * big(o.r), big(parts.p) * big(parts.q)) !== big(parts.n)) throw invalidJwk(bad);
      return new KeyData('private', 'rsa', parts);
    }
    case 'EC': {
      const bad = 'Invalid JWK EC key';
      if (typeof jwk.crv !== 'string') throw invalidJwk(bad);
      const curve = findCurve(jwk.crv);
      if (curve === undefined) throw cryptoError('INVALID_CURVE');
      const x = trim(bytes('x', bad)), y = trim(bytes('y', bad));
      if (x.length > curve.size || y.length > curve.size) throw invalidJwk(bad);
      const point = Buffer.concat([Buffer.from([4]), fit(x, curve.size), fit(y, curve.size)]);
      let key;
      if (jwk.d === undefined) { key = ecPublic(curve.name, point); if (key !== undefined) lacking(); } else {
        key = ecPrivate(curve.name, bytes('d', bad));
        // the public key must be that of the private one
        if (key !== undefined && !key.xy.equals(point.subarray(1))) key = undefined;
      }
      if (key === undefined) throw invalidJwk(bad);
      return key;
    }
    case 'OKP': {
      const bad = 'Invalid JWK OKP key', kind = typeof jwk.crv === 'string' ? kOfJwk[jwk.crv] : undefined;
      if (kind === undefined || kRaw[kind].akp) throw invalidJwk(bad);
      const pub = rawPublicKey(kind, bytes('x', bad));
      if (pub !== undefined) lacking();
      const key = jwk.d === undefined ? pub : rawPrivateKey(kind, bytes('d', bad));
      if (key === undefined || pub === undefined || !key.pub.equals(pub.pub)) throw invalidJwk(bad);
      return key;
    }
    case 'AKP': {
      const bad = 'Invalid JWK AKP key', kind = typeof jwk.alg === 'string' ? kOfJwk[jwk.alg] : undefined;
      if (kind === undefined || !kRaw[kind].akp) throw invalidJwk(typeof jwk.alg === 'string' ? 'Unsupported JWK AKP "alg"' : bad);
      const pub = rawPublicKey(kind, bytes('pub', bad));
      lacking();
      const key = jwk.priv === undefined ? pub : kRaw[kind].seed ? kRaw[kind].fromSeed(kind, bytes('priv', bad)) : rawPrivateKey(kind, bytes('priv', bad));
      if (key === undefined || pub === undefined || !key.pub.equals(pub.pub)) throw invalidJwk(bad);
      return key;
    }
    default: throw invalidJwk(`${kty} is not a supported JWK key type`);
  }
}
function fromRaw(format, data, kind, namedCurve) {
  if (kind === 'ec') {
    const curve = findCurve(namedCurve);
    if (curve === undefined) throw cryptoError('INVALID_CURVE');
    if (format === 'raw-seed') throw incompatible();
    const key = format === 'raw-public' ? ecPublic(curve.name, data, { compressed: false }) : data.length === curve.qsize ? ecPrivate(curve.name, data) : undefined;
    if (key === undefined) throw badData();
    return key;
  }
  const raw = kRaw[kind];
  if (raw === undefined) {
    if (kOid[kind] === undefined || kind === 'dhx') throw nativeError(TypeError, 'ERR_INVALID_ARG_VALUE', `Invalid asymmetricKeyType: ${kind.split('\0', 1)[0]}`);
    throw incompatible();
  }
  if (format === 'raw-public' ? false : (format === 'raw-seed') !== Boolean(raw.seed)) throw incompatible();
  const key = format === 'raw-public' ? rawPublicKey(kind, data) : raw.seed ? raw.fromSeed(kind, data) : rawPrivateKey(kind, data);
  if (key === undefined) throw badData();
  return key;
}
/** A key from what prepareAsymmetricKey() made of the caller's input. */
function readKey({ data, format, type, passphrase, namedCurve }, wantPrivate) {
  if (data instanceof KeyData) return data;
  if (format === 'jwk') return fromJwk(data, wantPrivate);
  if (format.startsWith('raw-')) return fromRaw(format, bytesOf(data), type, namedCurve);
  data = bytesOf(data);
  if (format === 'der') return wantPrivate || type === 'pkcs8' || type === 'sec1' || (type === 'pkcs1' && isPrivatePkcs1(data)) ? privateFromDer(data, type, passphrase) : publicFromDer(data, type);
  return fromPem(data, passphrase, wantPrivate);
}
/** PKCS#1 has a form for both: the private one starts with a version. */
function isPrivatePkcs1(data) { try { const k = readDer(data).seq(); return k.length > 2 || k[0].tag === 0x30; } catch { return false; } }

const secretKey = (bytes) => new KeyData('secret', undefined, { data: copyOf(bytes) });

module.exports = {
  KeyData, secretKey, readKey, readSpki, certificateKey, readPkcs8, readAlgorithm, readPss, hashIdOf: hashId, pbeDecrypt, roundsOf, pkcs12Kdf, ecPublic, ecPrivate, readPoint, rawPublicKey, rawPrivateKey, fromJwk, random, trim, fit, big, bitLength, kMostBits,
  incompatible, badData, undecodable, kRaw, kOid, kOfOid, kOfJwk, kHashOid, kPrf, kMgf1, kRsaParts, hashAlg, kZero, asn1, tlv, ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS, ERR_INVALID_ARG_VALUE,
};
