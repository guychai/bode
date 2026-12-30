'use strict';
// Signatures named by an AlgorithmIdentifier, as certificates and SPKACs have them.
const { KeyData, readPss, kOfOid } = require('internal/crypto/keydata');
const { verifyMessage } = require('internal/crypto/asym');

const kRsa = '1.2.840.113549.1.1', kNist = '2.16.840.1.101.3.4.3', kEcdsa = '1.2.840.10045.4';
/** The kind of key and the hash of each; the hash by its number in the binding. */
const kSigned = { __proto__: null, [`${kRsa}.10`]: ['rsa-pss'], '1.3.36.3.3.1.2': ['rsa', 15], '1.2.840.10040.4.3': ['dsa', 2], [`${kEcdsa}.1`]: ['ec', 2] };
for (const [at, hash] of [[4, 1], [5, 2], [14, 3], [11, 4], [12, 5], [13, 6], [15, 7], [16, 8]]) kSigned[`${kRsa}.${at}`] = ['rsa', hash];
for (let i = 0; i < 4; i++) {
  kSigned[`${kEcdsa}.3.${i + 1}`] = ['ec', 3 + i];
  kSigned[`${kNist}.${i + 1}`] = ['dsa', 3 + i];
  kSigned[`${kNist}.${i + 5}`] = ['dsa', 9 + i];
  kSigned[`${kNist}.${i + 9}`] = ['ec', 9 + i];
  kSigned[`${kNist}.${i + 13}`] = ['rsa', 9 + i];
}
/** What kind of key makes signatures of that name. The keys that sign whole messages share their own name with them. */
const keyKindOf = (oid) => (kSigned[oid]?.[0] ?? kOfOid[oid]);

/** Whether the BIT STRING `field` is key's signature over data. Anything wrong with the algorithm or its parameters is a no, and so are bits left over: a signature is whole bytes. */
function verifySigned(algorithm, key, data, field) {
  try {
    const sig = field.whole();
    const [id, params] = algorithm.seq(1, 2), oid = id.oid(), kind = keyKindOf(oid), [, hash] = kSigned[oid] ?? [];
    if (kind === 'rsa-pss') {
      const { pss: allowed } = key, pss = readPss(params);
      if ((key.kind !== 'rsa' && key.kind !== kind) || (allowed && (allowed.hash !== pss.hash || allowed.mgf !== pss.mgf || !(pss.salt >= allowed.salt)))) return false;
      return verifyMessage(new KeyData('public', kind, { n: key.n, e: key.e, pss }), pss.hash, data, sig, { padding: 6, saltLength: pss.salt });
    }
    return key.kind === kind && verifyMessage(key, hash, data, sig, kind === 'rsa' ? { padding: 1 } : {});
  } catch { return false; }
}
/** How many bits of work collisions take, by hash; those of the digests now broken are what OpenSSL says. */
const kDigestBits = { __proto__: null, 1: 39, 2: 63, 3: 112, 4: 128, 5: 192, 6: 256, 7: 112, 8: 128, 9: 112, 10: 128, 11: 192, 12: 256, 15: 80 };
const kWholeBits = { __proto__: null, ed25519: 128, ed448: 224, 'ml-dsa-44': 128, 'ml-dsa-65': 192, 'ml-dsa-87': 256 };
/** The same for what a signature was made over. What is not known here counts as broken. */
function signedBits(algorithm) {
  try {
    const [id, params] = algorithm.seq(1, 2), oid = id.oid(), kind = keyKindOf(oid);
    return kDigestBits[kind === 'rsa-pss' ? readPss(params).hash : kSigned[oid]?.[1]] ?? kWholeBits[kind] ?? 0;
  } catch { return 0; }
}
module.exports = { verifySigned, keyKindOf, signedBits };
