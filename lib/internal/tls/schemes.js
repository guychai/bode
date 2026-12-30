'use strict';
// How handshakes are signed: the signature schemes of TLS 1.3, which are the pairs of hash and signature of TLS 1.2.
const { signMessage, verifyMessage } = require('internal/crypto/asym');
const { sslConfigError } = require('internal/tls/ciphers');

/** id, name, OpenSSL's name for it, kind of key, hash, curve, whether RSA uses PSS. `old`: not in TLS 1.3. */
const kSchemes = [
  [0x0905, 'mldsa65', 'ml-dsa-65'], [0x0906, 'mldsa87', 'ml-dsa-87'], [0x0904, 'mldsa44', 'ml-dsa-44'],
  [0x0403, 'ecdsa_secp256r1_sha256', 'ec', 4, 'prime256v1'], [0x0503, 'ecdsa_secp384r1_sha384', 'ec', 5, 'secp384r1'], [0x0603, 'ecdsa_secp521r1_sha512', 'ec', 6, 'secp521r1'], [0x0807, 'ed25519', 'ed25519'], [0x0808, 'ed448', 'ed448'],
  [0x0809, 'rsa_pss_pss_sha256', 'rsa-pss', 4], [0x080a, 'rsa_pss_pss_sha384', 'rsa-pss', 5], [0x080b, 'rsa_pss_pss_sha512', 'rsa-pss', 6],
  [0x0804, 'rsa_pss_rsae_sha256', 'rsa', 4, 'pss'], [0x0805, 'rsa_pss_rsae_sha384', 'rsa', 5, 'pss'], [0x0806, 'rsa_pss_rsae_sha512', 'rsa', 6, 'pss'],
  [0x0401, 'rsa_pkcs1_sha256', 'rsa', 4], [0x0501, 'rsa_pkcs1_sha384', 'rsa', 5], [0x0601, 'rsa_pkcs1_sha512', 'rsa', 6], [0x0203, 'ecdsa_sha1', 'ec', 2], [0x0201, 'rsa_pkcs1_sha1', 'rsa', 2],
].map(([id, name, kind, hash, more]) => ({ id, name, kind, hash, curve: kind === 'ec' ? more : undefined, pss: kind === 'rsa-pss' || more === 'pss', old: hash === 2 || (kind === 'rsa' && more !== 'pss'), weak: hash === 2 }));
const byId = new Map(kSchemes.map((s) => [s.id, s]));
const kDefaultSchemes = kSchemes.filter((s) => !s.weak);
const kHashNames = { __proto__: null, 2: 'SHA1', 4: 'SHA256', 5: 'SHA384', 6: 'SHA512' };
/** As getSharedSigalgs() has them. */
function schemeText(s) {
  if (s.kind === 'ed25519') return 'Ed25519+UNDEF';
  if (s.kind === 'ed448') return 'Ed448+UNDEF';
  if (s.kind.startsWith('ml-dsa')) return `id-${s.kind}+UNDEF`;
  return s.hash === undefined ? s.name : `${s.pss ? 'RSA-PSS' : s.kind === 'ec' ? 'ECDSA' : 'RSA'}+${kHashNames[s.hash]}`;
}
/** A list like "RSA-PSS+SHA256:ed25519"; undefined for one that makes no sense. */
function parseSchemes(text) {
  const r = [];
  for (let name of text.split(':')) {
    const optional = name[0] === '?';
    if (optional) name = name.slice(1);
    const wanted = name.toLowerCase(), pair = /^(rsa|rsa-pss|pss|ecdsa)\+(sha1|sha256|sha384|sha512)$/.exec(wanted);
    const hit = kSchemes.filter((s) => s.name === wanted || (pair !== null && s.hash !== undefined && kHashNames[s.hash].toLowerCase() === pair[2] && (pair[1] === 'ecdsa' ? s.kind === 'ec' : pair[1] === 'rsa' ? s.kind === 'rsa' && !s.pss : s.kind === 'rsa' && s.pss)));
    if (hit.length === 0) { if (optional) continue; throw sslConfigError(0, 'reason(0)'); }
    for (const s of hit) if (!r.includes(s)) r.push(s);
  }
  return r;
}

/** RSASSA-PSS with a key bound to one hash, or too short for the hash, cannot take part. */
function fits(scheme, key, version) {
  if (scheme.kind !== key.kind) return false;
  if (version >= 0x304 && (scheme.old || (scheme.curve !== undefined && scheme.curve !== key.curve))) return false;
  if (version < 0x304 && scheme.hash === undefined && scheme.kind.startsWith('ml-dsa')) return false;
  if (key.kind === 'rsa-pss' && key.pss && (key.pss.hash !== scheme.hash || key.pss.mgf !== scheme.hash)) return false;
  // the padding needs room for the digest, a salt as long as it, and two bytes
  return !scheme.pss || key.size >= 2 * [32, 48, 64][scheme.hash - 4] + 2;
}
const optionsOf = (s) => (s.pss ? { padding: 6, saltLength: -1 } : s.kind === 'rsa' ? { padding: 1 } : {});
const sign = (scheme, key, data) => signMessage(key, scheme.hash, data, optionsOf(scheme));
function verify(scheme, key, data, sig) { try { return verifyMessage(key, scheme.hash, data, sig, optionsOf(scheme)) === true; } catch { return false; } }
/** Before TLS 1.2 there was no choice: MD5 and SHA-1 together for RSA, SHA-1 for the others. */
const kOldRsa = { id: 0, name: 'rsa_md5_sha1', kind: 'rsa', hash: 19, pss: false, old: true }, kOldEc = byId.get(0x0203);
const oldScheme = (key) => (key.kind === 'rsa' ? kOldRsa : key.kind === 'ec' ? kOldEc : undefined);

module.exports = { byId, kDefaultSchemes, parseSchemes, schemeText, fits, sign, verify, oldScheme };
