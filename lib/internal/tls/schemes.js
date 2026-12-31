'use strict';
// How handshakes are signed: the signature schemes of TLS 1.3, which are the pairs of hash and signature of TLS 1.2.
const { signMessage, verifyMessage, encrypt } = require('internal/crypto/asym');
const { sslConfigError } = require('internal/tls/ciphers');
const { kLevelBits } = require('internal/tls/groups');
const { kAlert, SslError, innerError } = require('internal/tls/errors');

/** id, name, OpenSSL's name for it, kind of key, hash, curve, whether RSA uses PSS. `old`: not in TLS 1.3; `new`: only there. */
const kSchemes = [
  [0x0905, 'mldsa65', 'ml-dsa-65'], [0x0906, 'mldsa87', 'ml-dsa-87'], [0x0904, 'mldsa44', 'ml-dsa-44'],
  [0x0403, 'ecdsa_secp256r1_sha256', 'ec', 4, 'prime256v1'], [0x0503, 'ecdsa_secp384r1_sha384', 'ec', 5, 'secp384r1'], [0x0603, 'ecdsa_secp521r1_sha512', 'ec', 6, 'secp521r1'], [0x0807, 'ed25519', 'ed25519'], [0x0808, 'ed448', 'ed448'],
  [0x081a, 'ecdsa_brainpoolP256r1tls13_sha256', 'ec', 4, 'brainpoolP256r1'], [0x081b, 'ecdsa_brainpoolP384r1tls13_sha384', 'ec', 5, 'brainpoolP384r1'], [0x081c, 'ecdsa_brainpoolP512r1tls13_sha512', 'ec', 6, 'brainpoolP512r1'],
  [0x0809, 'rsa_pss_pss_sha256', 'rsa-pss', 4], [0x080a, 'rsa_pss_pss_sha384', 'rsa-pss', 5], [0x080b, 'rsa_pss_pss_sha512', 'rsa-pss', 6],
  [0x0804, 'rsa_pss_rsae_sha256', 'rsa', 4, 'pss'], [0x0805, 'rsa_pss_rsae_sha384', 'rsa', 5, 'pss'], [0x0806, 'rsa_pss_rsae_sha512', 'rsa', 6, 'pss'],
  [0x0401, 'rsa_pkcs1_sha256', 'rsa', 4], [0x0501, 'rsa_pkcs1_sha384', 'rsa', 5], [0x0601, 'rsa_pkcs1_sha512', 'rsa', 6],
  [0x0303, 'ecdsa_sha224', 'ec', 3], [0x0203, 'ecdsa_sha1', 'ec', 2], [0x0301, 'rsa_pkcs1_sha224', 'rsa', 3], [0x0201, 'rsa_pkcs1_sha1', 'rsa', 2],
  [0x0302, 'dsa_sha224', 'dsa', 3], [0x0202, 'dsa_sha1', 'dsa', 2], [0x0402, 'dsa_sha256', 'dsa', 4], [0x0502, 'dsa_sha384', 'dsa', 5], [0x0602, 'dsa_sha512', 'dsa', 6],
].map(([id, name, kind, hash, more]) => ({ id, name, kind, hash, curve: kind === 'ec' ? more : undefined, pss: kind === 'rsa-pss' || more === 'pss', new: kind.startsWith('ml-dsa') || /tls13/.test(name), old: hash < 4 || kind === 'dsa' || (kind === 'rsa' && more !== 'pss'), weak: hash < 4 || kind === 'dsa',
  bits: { 2: 64, 3: 112, 4: 128, 5: 192, 6: 256 }[hash] ?? { ed448: 224, 'ml-dsa-65': 192, 'ml-dsa-87': 256 }[kind] ?? 128 }));
const byId = new Map(kSchemes.map((s) => [s.id, s]));
/** What a context lets be used: the schemes it was given, or all, as far as its level of security goes. */
const schemesOf = ({ schemes = kSchemes, level }) => schemes.filter((s) => s.bits >= kLevelBits[level]);
const kHashNames = { __proto__: null, 2: 'SHA1', 3: 'SHA224', 4: 'SHA256', 5: 'SHA384', 6: 'SHA512' };
/** As getSharedSigalgs() has them. */
function schemeText(s) {
  if (s.kind === 'ed25519') return 'Ed25519+UNDEF';
  if (s.kind === 'ed448') return 'Ed448+UNDEF';
  if (s.kind.startsWith('ml-dsa')) return `id-${s.kind}+UNDEF`;
  return s.hash === undefined ? s.name : `${s.pss ? 'RSA-PSS' : s.kind === 'ec' ? 'ECDSA' : s.kind.toUpperCase()}+${kHashNames[s.hash]}`;
}
/** A list like "RSA-PSS+SHA256:ed25519"; undefined for one that makes no sense. */
function parseSchemes(text) {
  const r = [];
  for (let name of text.split(':')) {
    const optional = name[0] === '?';
    if (optional) name = name.slice(1);
    const wanted = name.toLowerCase(), pair = /^(rsa|rsa-pss|pss|ecdsa|dsa)\+(sha1|sha224|sha256|sha384|sha512)$/.exec(wanted);
    const hit = kSchemes.filter((s) => s.name.toLowerCase() === wanted || (pair !== null && s.hash !== undefined && kHashNames[s.hash].toLowerCase() === pair[2] && (pair[1] === 'dsa' ? s.kind === 'dsa' : pair[1] === 'ecdsa' ? s.kind === 'ec' && !s.new : pair[1] === 'rsa' ? s.kind === 'rsa' && !s.pss : s.kind === 'rsa' && s.pss)));
    if (hit.length === 0) { if (optional) continue; throw sslConfigError(0, 'reason(0)'); }
    for (const s of hit) if (!r.includes(s)) r.push(s);
  }
  return r;
}

/** RSASSA-PSS with a key bound to one hash, or too short for the hash, cannot take part. */
function fits(scheme, key, version) {
  if (scheme.kind !== key.kind) return false;
  if (version >= 0x304 && (scheme.old || (scheme.curve !== undefined && scheme.curve !== key.curve))) return false;
  if (version < 0x304 && scheme.new) return false;
  if (key.kind === 'rsa-pss' && key.pss && (key.pss.hash !== scheme.hash || key.pss.mgf !== scheme.hash)) return false;
  // the padding needs room for the digest, a salt as long as it, and two bytes
  return !scheme.pss || key.size >= 2 * [32, 48, 64][scheme.hash - 4] + 2;
}
const optionsOf = (s) => (s.pss ? { padding: 6, saltLength: -1 } : s.kind === 'rsa' ? { padding: 1 } : {});
const sign = (scheme, key, data) => signMessage(key, scheme.hash, data, optionsOf(scheme));
function verify(scheme, key, data, sig) { try { return verifyMessage(key, scheme.hash, data, sig, optionsOf(scheme)) === true; } catch { return false; } }
/** Whether a signature is written as those of ECDSA and DSA are: two numbers above 0 in as few bytes as they take, and nothing else. */
function isPair(b) {
  let at = b[1] === 0x81 ? 3 : 2;
  if (b[0] !== 0x30 || (at === 3 ? b[2] < 128 : b[1] > 127) || b[at - 1] !== b.length - at) return false;
  for (let i = 0; i < 2; i++) { const n = b[at + 1]; if (b[at] !== 2 || !(n > 0) || n > 127 || at + 2 + n > b.length || b[at + 2] > 127 || (n > 1 && b[at + 2] === 0 && b[at + 3] < 128)) return false; at += 2 + n; }
  return at === b.length;
}
/** What OpenSSL says of a signature that is wrong. There is no secret in it. */
function whyNot(scheme, key, sig) {
  const rsa = (number, reason) => innerError(kAlert.decryptError, 'rsa routines', number, reason);
  if ((key.kind === 'ec' || key.kind === 'dsa') && !isPair(sig)) return new SslError(kAlert.decryptError, 123, 'bad signature');
  if (!key.kind.startsWith('rsa')) return innerError(kAlert.decryptError, 'digital envelope routines', 234, 'provider signature failure');
  if (scheme.pss) {
    let em;
    try { em = encrypt(key, sig.length < key.size ? Buffer.concat([Buffer.alloc(key.size - sig.length), sig]) : sig, { padding: 3 }); } catch { return sig.length > key.size ? rsa(108, 'data greater than mod len') : rsa(132, 'data too large for modulus'); }
    if (em[0] & (0xff << ((key.bits - 1) % 8)) & 0xff) return rsa(133, 'first octet invalid');
    if (em[em.length - 1] !== 0xbc) return rsa(134, 'last octet invalid');
  }
  return rsa(104, 'bad signature');
}
/** Before TLS 1.2 there was no choice: MD5 and SHA-1 together for RSA, SHA-1 for the others. */
const kOldRsa = { id: 0, name: 'rsa_md5_sha1', kind: 'rsa', hash: 19, pss: false, old: true }, kOldOthers = { __proto__: null, ec: byId.get(0x0203), dsa: byId.get(0x0202) };
const oldScheme = (key) => (key.kind === 'rsa' ? kOldRsa : kOldOthers[key.kind]);

/** The kinds of keys with which a suite's server can sign, and the number each has as a type of certificate. */
const kKinds = { __proto__: null, RSA: ['rsa', 'rsa-pss'], DSS: ['dsa'], ECDSA: ['ec', 'ed25519', 'ed448'] };
const typeOf = (kind) => (kKinds.RSA.includes(kind) ? 1 : kind === 'dsa' ? 2 : 64);

module.exports = { byId, kKinds, typeOf, schemesOf, parseSchemes, schemeText, fits, sign, verify, whyNot, oldScheme };
