'use strict';
// The keys of ML-KEM, ML-DSA and SLH-DSA. Those of the first two are best kept as the seed they were made from; what the
// operations use, the expanded key, can also come alone, and then there is no seed to give.
const { wrap, nativeError, osslError, osslText, copyOf } = require('internal/crypto/util');
const { tlv } = require('internal/crypto/der');

const kNone = Buffer.alloc(0);
const run = (...args) => wrap(sys.cryptoPq(...args)), says = (...args) => run(...args)[0] === 1;
/** The same within the steps of a computation. */
function* ask(...args) { return wrap(yield [sys.cryptoPq, ...args]); }
function* asks(...args) { return (yield* ask(...args))[0] === 1; }
const fresh = (n) => { const b = Buffer.alloc(n); sys.cryptoRandom(b, 0, n); return b; };
const make = (type, kind, parts) => new (require('internal/crypto/keydata').KeyData)(type, kind, parts);
/** What OpenSSL says of a private key whose parts do not agree. */
const badKey = () => {
  const text = osslText('PROV', 158, 'invalid key');
  return osslError('PROV', 158, 'invalid key', [osslText('EVP', 118, 'unsupported private key algorithm'), osslText('EVP', 156, 'unsupported algorithm'), text]);
};
/** Both seeded kinds: the forms of their private keys in PKCS#8 are a seed, an expanded key, or the two together. */
const seeded = (seed, priv, expand, publicOf) => ({
  seed,
  akp: true,
  fromSeed(kind, b) { return b.length === seed ? make('private', kind, { ...expand(b), seed: copyOf(b), inner: tlv(0x80, b) }) : undefined; },
  read(kind, d) {
    if (d.tag === 0x80) return this.fromSeed(kind, d.body) ?? refuse();
    if (d.tag === 4) { if (d.body.length !== priv) refuse(); const b = copyOf(d.body), pub = publicOf(b); return pub.length === 0 ? refuse() : make('private', kind, { priv: b, pub }); }
    const [a, b] = d.seq(2), key = this.fromSeed(kind, a.octets());
    if (key === undefined || b.octets().length !== priv || !sys.cryptoEqual(key.priv, b.octets())) refuse();
    return key;
  },
});
function refuse() { throw badKey(); }

const kPq = { __proto__: null }, kPqOid = { __proto__: null };
[512, 768, 1024].forEach((bits, i) => {
  const k = i + 2, pub = 384 * k + 32, at = 384 * k;
  kPqOid[`ml-kem-${bits}`] = `2.16.840.1.101.3.4.4.${i + 1}`;
  kPq[`ml-kem-${bits}`] = {
    ...seeded(64, 768 * k + 96, (b) => { const priv = run(0, k, b); return { priv, pub: copyOf(priv.subarray(at, at + pub)) }; }, (b) => (says(3, k, b, fresh(32)) ? copyOf(b.subarray(at, at + pub)) : kNone)),
    pub,
    jwk: `ML-KEM-${bits}`,
    checkPublic: (b) => says(4, k, b),
    * encapsulate(key) { const r = yield* ask(1, k, key.pub, fresh(32)); return r.length === 0 ? undefined : { sharedKey: copyOf(r.subarray(0, 32)), ciphertext: copyOf(r.subarray(32)) }; },
    * decapsulate(key, c) { const r = yield* ask(2, k, key.priv, c); return r.length === 0 ? undefined : r; },
  };
});
[[44, 1312, 2560], [65, 1952, 4032], [87, 2592, 4896]].forEach(([n, pub, priv], i) => {
  kPqOid[`ml-dsa-${n}`] = `2.16.840.1.101.3.4.3.${17 + i}`;
  kPq[`ml-dsa-${n}`] = {
    ...seeded(32, priv, (b) => { const r = run(5, n, b); return { priv: copyOf(r.subarray(pub)), pub: copyOf(r.subarray(0, pub)) }; }, (b) => run(6, n, b)),
    pub,
    jwk: `ML-DSA-${n}`,
    sign: (key, data, context) => ask(7, n, key.priv, context, data, fresh(32)),
    verify: (key, data, context, sig) => asks(8, n, key.pub, context, data, sig),
  };
});
['sha2-128s', 'sha2-128f', 'sha2-192s', 'sha2-192f', 'sha2-256s', 'sha2-256f', 'shake-128s', 'shake-128f', 'shake-192s', 'shake-192f', 'shake-256s', 'shake-256f'].forEach((name, i) => {
  const n = [16, 24, 32][(i % 6) >> 1], kind = `slh-dsa-${name}`;
  kPqOid[kind] = `2.16.840.1.101.3.4.3.${20 + i}`;
  // the private key ends with the public one; whether that is the right one takes as long to see as to make a key, and Node does not look
  const fromPrivate = (kind, b) => (b.length === 4 * n ? make('private', kind, { priv: copyOf(b), pub: copyOf(b.subarray(2 * n)), inner: copyOf(b) }) : undefined);
  kPq[kind] = {
    pub: 2 * n,
    priv: 4 * n,
    akp: true,
    jwk: `${kind.slice(0, -1).toUpperCase()}${kind.at(-1)}`,
    fromPrivate,
    read: (kind, d, body) => fromPrivate(kind, body) ?? refuse(),
    * generate(kind) { return fromPrivate(kind, yield* ask(9, i, fresh(3 * n))); },
    sign: (key, data, context) => ask(10, i, key.priv, context, data, fresh(n)),
    verify: (key, data, context, sig) => asks(11, i, key.pub, context, data, sig),
  };
});

module.exports = { kPq, kPqOid };
