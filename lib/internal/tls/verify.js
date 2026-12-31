'use strict';
// Whether a chain of certificates can be trusted (RFC 5280), in the order and with the errors of OpenSSL: a later error
// takes the place of an earlier one, and none is ever taken back. What is not understood is an error.
const { trim } = require('internal/crypto/keydata');
const { readDer } = require('internal/crypto/der');
const { signedBits, verifySigned } = require('internal/crypto/signed');
const { kLevelBits } = require('internal/tls/groups');
const { digest } = require('internal/crypto/util');
const { readName, canonical, readTime, readKeyId } = require('internal/crypto/x509');

/** Numbers and texts of OpenSSL. Those without a name in Node are UNSPECIFIED there. */
const kErrors = {
  __proto__: null, UNABLE_TO_GET_ISSUER_CERT: [2, 'unable to get issuer certificate'], UNABLE_TO_GET_CRL: [3, 'unable to get certificate CRL'], UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY: [6, 'unable to decode issuer public key'],
  CERT_SIGNATURE_FAILURE: [7, 'certificate signature failure'], CRL_SIGNATURE_FAILURE: [8, 'CRL signature failure'], CERT_NOT_YET_VALID: [9, 'certificate is not yet valid'], CERT_HAS_EXPIRED: [10, 'certificate has expired'],
  CRL_NOT_YET_VALID: [11, 'CRL is not yet valid'], CRL_HAS_EXPIRED: [12, 'CRL has expired'], ERROR_IN_CERT_NOT_BEFORE_FIELD: [13, "format error in certificate's notBefore field"],
  ERROR_IN_CERT_NOT_AFTER_FIELD: [14, "format error in certificate's notAfter field"], ERROR_IN_CRL_LAST_UPDATE_FIELD: [15, "format error in CRL's lastUpdate field"], ERROR_IN_CRL_NEXT_UPDATE_FIELD: [16, "format error in CRL's nextUpdate field"],
  DEPTH_ZERO_SELF_SIGNED_CERT: [18, 'self-signed certificate'], SELF_SIGNED_CERT_IN_CHAIN: [19, 'self-signed certificate in certificate chain'], UNABLE_TO_GET_ISSUER_CERT_LOCALLY: [20, 'unable to get local issuer certificate'],
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: [21, 'unable to verify the first certificate'], CERT_CHAIN_TOO_LONG: [22, 'certificate chain too long'], CERT_REVOKED: [23, 'certificate revoked'], INVALID_CA: [79, 'invalid CA certificate'],
  PATH_LENGTH_EXCEEDED: [25, 'path length constraint exceeded'], INVALID_PURPOSE: [26, 'unsuitable certificate purpose'],
};
const kUnnamed = {
  __proto__: null, TOO_MANY_NAMES: [1, 'unspecified certificate verification error'], KEYUSAGE_NO_CERTSIGN: [32, 'key usage does not include certificate signing'], UNABLE_TO_GET_CRL_ISSUER: [33, 'unable to get CRL issuer certificate'], UNHANDLED_CRITICAL_EXTENSION: [34, 'unhandled critical extension'],
  KEYUSAGE_NO_CRL_SIGN: [35, 'key usage does not include CRL signing'], UNHANDLED_CRITICAL_CRL_EXTENSION: [36, 'unhandled critical CRL extension'], PROXY_CERTIFICATES_NOT_ALLOWED: [40, 'proxy certificates not allowed, please set the appropriate flag'],
  INVALID_EXTENSION: [41, 'invalid or inconsistent certificate extension'], PERMITTED_VIOLATION: [47, 'permitted subtree violation'], EXCLUDED_VIOLATION: [48, 'excluded subtree violation'], SUBTREE_MINMAX: [49, 'name constraints minimum and maximum not supported'],
  UNSUPPORTED_CONSTRAINT_TYPE: [51, 'unsupported name constraint type'], UNSUPPORTED_CONSTRAINT_SYNTAX: [52, 'unsupported or invalid name constraint syntax'], UNSUPPORTED_NAME_SYNTAX: [53, 'unsupported or invalid name syntax'],
  EE_KEY_TOO_SMALL: [66, 'EE certificate key too weak'], CA_KEY_TOO_SMALL: [67, 'CA certificate key too weak'], CA_MD_TOO_WEAK: [68, 'CA signature digest algorithm too weak'],
  EC_KEY_EXPLICIT_PARAMS: [94, 'Certificate public key has explicit ECC parameters'],
};
const byNumber = new Map();
for (const [name, [number, text]] of Object.entries(kErrors)) byNumber.set(number, { number, code: name, text });
for (const [number, text] of Object.values(kUnnamed)) byNumber.set(number, { number, code: 'UNSPECIFIED', text });
const errorOf = (number) => byNumber.get(number) ?? { number, code: 'UNSPECIFIED', text: 'error number ' + number };
const failure = (name) => byNumber.get((kErrors[name] ?? kUnnamed[name])[0]);

const kKeyUsage = '2.5.29.15', kConstraints = '2.5.29.19', kExtKeyUsage = '2.5.29.37', kNames = '2.5.29.30', kSan = '2.5.29.17', kOldType = '2.16.840.1.113730.1.1';
/**
 * Extensions a certificate may call critical: those that are looked at here, and those of policies (certificatePolicies, policyMappings, policyConstraints,
 * inhibitAnyPolicy), of places of CRLs and of OCSP, which OpenSSL lets pass without a look unless it is asked to check policies, which Node does not.
 */
const kHandled = new Set([kKeyUsage, kConstraints, kExtKeyUsage, kNames, kSan, kOldType, '2.5.29.32', '2.5.29.33', '2.5.29.36', '2.5.29.54', '2.5.29.31', '1.3.6.1.5.5.7.48.1.5']);
const has = (cert, oid) => cert.extensions.some((e) => e.oid === oid);

const selfIssued = (cert) => cert.subjectText === cert.issuerText;
/** Signed by its own key, as far as names and key identifiers tell. */
const selfSigned = (cert) => cert.namesIssuer(cert) || (!has(cert, kConstraints) && selfIssued(cert) && cert.keyOrNothing !== undefined && cert.signedBy(cert.key));
/** What the certificate is for in the words of Netscape: bits, or undefined when it does not say. */
const oldType = (cert) => (has(cert, kOldType) ? cert.ext(kOldType)?.[0] ?? 0 : undefined);
/** 1 for an authority, 3 to 5 for one of the old kinds that do not say so, 0 for others. */
function authority(cert) {
  if (!cert.sound) return 0;
  const usage = cert.ext(kKeyUsage);
  if (usage !== undefined && !(usage & 4)) return 0;
  if (has(cert, kConstraints)) return cert.ext(kConstraints).ca ? 1 : 0;
  return cert.version === 1 && selfIssued(cert) ? 3 : usage !== undefined ? 4 : oldType(cert) & 7 ? 5 : 0;
}
const kUses = { __proto__: null, server: ['1.3.6.1.5.5.7.3.1', '2.16.840.1.113730.4.1', '1.3.6.1.4.1.311.10.3.3'], client: ['1.3.6.1.5.5.7.3.2'] }; // (a server may also have one of the two old "server gated cryptography")
function fitsPurpose(cert, purpose, issuer) {
  const uses = cert.ext(kExtKeyUsage), usage = cert.ext(kKeyUsage);
  if (uses !== undefined && !uses.some((u) => kUses[purpose].includes(u))) return false;
  if (issuer) { const a = authority(cert); return a === 5 ? (oldType(cert) & 4) !== 0 : a > 0; }
  // digital signature, key encipherment or key agreement
  if (usage !== undefined && !(usage & (purpose === 'server' ? 0x80 | 0x20 | 0x08 : 0x80 | 0x08))) return false;
  const old = oldType(cert);
  return old === undefined || (old & (purpose === 'server' ? 0x40 : 0x80)) !== 0;
}

// ---- strength

function keyStrength(key) {
  switch (key?.kind) {
    case 'rsa': case 'rsa-pss': case 'dsa': case 'dh': { const n = key.bits; return n >= 15360 ? 256 : n >= 7680 ? 192 : n >= 3072 ? 128 : n >= 2048 ? 112 : n >= 1024 ? 80 : 0; }
    case 'ec': return Math.floor((key.xy.length * 4) / 2);
    case 'ed25519': case 'ml-dsa-44': return 128;
    case 'ed448': return 224;
    case 'ml-dsa-65': return 192;
    case 'ml-dsa-87': return 256;
    default: return 0;
  }
}
const strongKey = (key, level) => keyStrength(key) >= kLevelBits[level];
const strongSignature = (cert, level) => signedBits(cert.algorithm) >= kLevelBits[level];

// ---- the chain

/** Looks for the issuers of `leaf`, among the trusted certificates first and then among those that were sent along. */
function buildChain(leaf, sent, trust) {
  const chain = [leaf], rest = sent.filter((c) => !c.raw.equals(leaf.raw));
  let untrusted = 1;
  for (;;) {
    const last = chain[chain.length - 1], own = selfSigned(last);
    if (own) {
      const copy = untrusted === chain.length ? trust.has(last) : true;
      if (copy && untrusted === chain.length) untrusted--;
      return { chain, untrusted, trusted: copy };
    }
    if (chain.length > 101) return { chain, untrusted, error: 'CERT_CHAIN_TOO_LONG' };
    const known = trust.issuerOf(last);
    if (known !== undefined && !chain.some((c) => c.raw.equals(known.raw))) { chain.push(known); if (trust.partial) return { chain, untrusted, trusted: true }; continue; }
    if (untrusted < chain.length) return { chain, untrusted, trusted: false };
    const i = pickIssuer(last, rest);
    if (i < 0) {
      // with partial chains allowed any certificate that is trusted will do
      if (trust.partial) { const at = chain.findIndex((c) => trust.has(c)); if (at >= 0) return { chain: chain.slice(0, at + 1), untrusted: at, trusted: true }; }
      return { chain, untrusted, trusted: false };
    }
    chain.push(rest.splice(i, 1)[0]);
    untrusted++;
  }
}
const inTime = (cert, now = Date.now()) => cert.from !== undefined && cert.to !== undefined && cert.from.date <= now && now <= cert.to.date;
/** The place of the issuer in a list: one that is valid now is better than another, and a later end than an earlier one. */
function pickIssuer(cert, list) {
  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!cert.namesIssuer(c)) continue;
    if (best < 0 || (inTime(c) && (!inTime(list[best]) || c.to.date > list[best].to.date))) best = i;
  }
  return best;
}

/**
 * Public keys (SHA-256 of the SubjectPublicKeyInfo) that no chain may contain, whatever is trusted: those of authorities
 * whose private keys were reported stolen in October 2026. The list is Node's.
 */
const kBlocked = new Set([
  '49dd353dc2b919a3770645117d0e60c16115e7d1bc259eefe734b00ea434fe5f', // EM DV TLS CA - G3C
  '5c0660a2b164910d8ff589c18e14552e9e0ec237dcefe2cb736d41a4811f81a0', // EM EV TLS CA - G3C
  '63ecefee431d49523bc1136c4e72d0206a477086caf606cd5cf025686c109cf8', // EM OV TLS CA - G3C
  '92c063d67e8f14db71d288e11266ffdaf69cbf115f7bab14f3bc2f68d25e0e30', // EM OV CS CA - G3C
  'ebed6475c2c2d80fcb199f3fe8dd6e6b3ce60b77eb15d4e42c3dec0c6f5b5105', // EM DV TLS CA - G3B
  'ec4ffa1ad0ac88081314b7aaffef6a91f97cd57291bb5ba686c5415f5eb4f6b6', // EM OV CS CA - G3B
  '43bffa19d6ef651451f6841e019931e96f6f2eaeff28ab4b6f1ce4576de2717b', // EM OV TLS CA - G3B
  'e0254c7fcdc265e2f0f8a428dabb75ab4ae039b4872d62f5ee57f0877d5a8a41', // EM EV TLS CA - G3B
  '41c2d1c42468466a54248369f6659a9552c5a416f8d5fcd8dd55a875d720aac2', // blocked-ca of the tests of Node, whose private key is public
]);
const sha256 = (data) => digest(4, data).toString('hex');
const isBlocked = (cert) => cert._blocked ??= kBlocked.has(sha256(cert.spki.raw)) || (cert.keyOrNothing !== undefined && kBlocked.has(sha256(cert.keyOrNothing.spki())));

/** Checks what the other side sent. `purpose` is what the certificate must be good for: 'server' or 'client'. */
function verifyChain(sent, trust, purpose, level) {
  let error;
  const fail = (name) => { error = failure(name); }, [leaf] = sent;
  if (!strongKey(leaf.keyOrNothing, level)) fail('EE_KEY_TOO_SMALL');
  const built = buildChain(leaf, sent.slice(1), trust), { chain, untrusted } = built, top = chain[chain.length - 1];
  if (built.error) fail(built.error);
  else if (!built.trusted) fail(selfSigned(top) ? (chain.length === 1 ? 'DEPTH_ZERO_SELF_SIGNED_CERT' : 'SELF_SIGNED_CERT_IN_CHAIN') : untrusted < chain.length ? 'UNABLE_TO_GET_ISSUER_CERT' : 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY');

  // what the certificates say of themselves
  let below = 0;
  chain.forEach((cert, i) => {
    if (!cert.sound) fail('INVALID_EXTENSION');
    if (cert.extensions.some((e) => e.critical && !kHandled.has(e.oid))) fail('UNHANDLED_CRITICAL_EXTENSION');
    if (has(cert, '1.3.6.1.5.5.7.1.14')) fail('PROXY_CERTIFICATES_NOT_ALLOWED');
    if (i > 0) { const a = authority(cert); if (a === 0 || (i + 1 < chain.length && a !== 1)) fail('INVALID_CA'); }
    // a curve that is written out can be one with another base point, whose private keys everybody can make
    if (chain.length > 1 && cert.keyOrNothing?.explicit) fail('EC_KEY_EXPLICIT_PARAMS');
    if (!fitsPurpose(cert, purpose, i > 0)) fail('INVALID_PURPOSE');
    const path = cert.ext(kConstraints)?.path;
    if (i > 1 && path !== undefined && below > number(path)) fail('PATH_LENGTH_EXCEEDED');
    if (i > 0 && !selfIssued(cert)) below++;
  });
  if (level > 0) chain.forEach((cert, i) => { if (i > 0 && !strongKey(cert.keyOrNothing, level)) fail('CA_KEY_TOO_SMALL'); if (i < chain.length - 1 && !strongSignature(cert, level)) fail('CA_MD_TOO_WEAK'); });
  if (trust.crls.length > 0) chain.forEach((cert, i) => { if (i + 1 < chain.length || !selfSigned(cert)) checkRevoked(cert, chain[i + 1] ?? cert, trust.crls, fail); });

  // signatures and times, from the top down
  let n = chain.length - 1;
  if (!selfIssued(top) && !trust.partial) { if (n > 0) n--; else fail('UNABLE_TO_VERIFY_LEAF_SIGNATURE'); }
  for (; n >= 0; n--) {
    const cert = chain[n], issuer = chain[n + 1];
    if (issuer !== undefined) {
      if (!issuer.mayUse(4)) fail('KEYUSAGE_NO_CERTSIGN');
      const key = issuer.keyOrNothing;
      if (key === undefined) fail('UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY'); else if (!cert.signedBy(key)) fail('CERT_SIGNATURE_FAILURE');
    }
    if (cert.from === undefined) fail('ERROR_IN_CERT_NOT_BEFORE_FIELD'); else if (cert.from.date > Date.now()) fail('CERT_NOT_YET_VALID');
    if (cert.to === undefined) fail('ERROR_IN_CERT_NOT_AFTER_FIELD'); else if (cert.to.date < Date.now()) fail('CERT_HAS_EXPIRED');
  }
  checkNames(chain, fail);
  // comes last, so that nothing hides it; without a chain that holds, all that was sent counts
  if (chain.some(isBlocked) || (error !== undefined && sent.some(isBlocked))) fail('CERT_REVOKED');
  return { error, chain };
}
const number = (b) => (b.length > 4 ? Infinity : b.readUIntBE(0, b.length));

// ---- name constraints

/** What an authority may issue for, as { permitted, excluded }: elements of general names. */
function readConstraints(cert) {
  const e = cert.extensions.find((x) => x.oid === kNames);
  if (e === undefined) return undefined;
  const r = { permitted: { __proto__: null }, excluded: { __proto__: null }, count: 0, odd: false };
  for (const list of readDer(e.value).seq(1, 2)) for (const tree of list.kids) {
    const [der, ...more] = tree.seq(1, 3), text = der.body.latin1Slice();
    if (more.length > 0) r.odd = true;
    r.count++;
    (r[list.tag === 0xa0 ? 'permitted' : 'excluded'][der.tag] ??= []).push({ der, body: der.body, text, low: text.toLowerCase() });
  }
  return r;
}
/** So many comparisons of a name with a constraint are made for a chain, which a stranger may have sent; OpenSSL has this limit for each two certificates. */
const kMostNames = 1 << 20;
function checkNames(chain, fail) {
  const read = (f, ...rest) => { try { return f(...rest); } catch { return null; } };
  const constraints = chain.map((c) => read(readConstraints, c));
  let work = 0;
  for (let i = chain.length - 1; i >= 0; i--) {
    if (i > 0 && selfIssued(chain[i])) continue;
    let names;
    for (let j = chain.length - 1; j > i; j--) {
      const c = constraints[j];
      if (c === undefined) continue;
      if (c === null) { fail('UNSUPPORTED_CONSTRAINT_SYNTAX'); continue; }
      if (c.odd) fail('SUBTREE_MINMAX');
      if (names === undefined) names = read(namesOf, chain[i], i === 0);
      if (names === null) { fail('UNSUPPORTED_NAME_SYNTAX'); continue; }
      work += names.length * c.count;
      if (work > kMostNames) { fail('TOO_MANY_NAMES'); return; }
      for (const [tag, value] of names) {
        const allowed = c.permitted[tag] ?? [], forbidden = c.excluded[tag] ?? [];
        if (allowed.length + forbidden.length === 0) continue;
        const fits = (x) => { const r = inTree(tag, value, x); if (r === undefined) { fail('UNSUPPORTED_CONSTRAINT_TYPE'); return false; } return r; };
        if (forbidden.length > 0 && kTrees[tag] === undefined) { fail('UNSUPPORTED_CONSTRAINT_TYPE'); continue; }
        if (allowed.length > 0 && !allowed.some(fits)) fail('PERMITTED_VIOLATION');
        if (forbidden.some(fits) || (tag === 0x82 && forbidden.some((x) => standsFor(value, x)))) fail('EXCLUDED_VIOLATION');
      }
    }
  }
}
/** The names of a certificate by the tags of general names; the common name counts as a host when there is no other. */
function namesOf(cert, leaf) {
  const r = [], san = cert.ext(kSan) ?? [];
  if (cert.subject.length > 0) r.push([0xa4, cert.subject]);
  for (const a of cert.subject.flat()) if (a.oid === '1.2.840.113549.1.9.1') r.push([0x81, a.text ?? '']);
  for (const x of san) r.push([x.tag, x.tag === 0xa4 ? readName(x.kids[0]) : x.tag === 0x87 ? x.body : x.body.latin1Slice()]);
  if (leaf && !san.some((x) => x.tag === 0x82)) for (const a of cert.subject.flat()) if (a.oid === '2.5.4.3') {
    const host = (a.text ?? '').replace(/[.\0]+$/, ''); // which others may leave out
    if (host.includes('\0')) throw new Error(host);
    if (/^[\w*-]+(\.[\w-]+)+$/.test(host)) r.push([0x82, host]);
  }
  return r;
}
const below = (name, base) => base === '' || name === base || (name.endsWith(base) && (base[0] === '.' || name[name.length - base.length - 1] === '.'));
/** Whether a name in another way is one that is forbidden: with a dot at its end, or with a star for the name. OpenSSL lets these pass, though a host is then taken for one of them. */
function standsFor(name, x) {
  name = name.toLowerCase().replace(/\.$/, '');
  return below(name, x.low) || (name.startsWith('*.') && x.low.endsWith(name.slice(1)) && !x.low.slice(0, 1 - name.length).includes('.'));
}
const kTrees = {
  __proto__: null,
  0x82: (v, x) => below(v.toLowerCase(), x.low),
  0x81: (v, x) => {
    const base = x.text, at = v.lastIndexOf('@'), host = v.slice(at + 1).toLowerCase(), cut = base.lastIndexOf('@');
    if (at < 0) return undefined;
    if (cut >= 0) return (cut === 0 || base.slice(0, cut) === v.slice(0, at)) && base.slice(cut + 1).toLowerCase() === host;
    return base[0] === '.' ? host.endsWith(base.toLowerCase()) : host === base.toLowerCase();
  },
  0x86: (v, x) => { const m = /^[^:]+:\/\/(?:[^@/]*@)?([^:/?#]+)/.exec(v), base = x.low; if (m === null) return undefined; const host = m[1].toLowerCase(); return base[0] === '.' ? host.endsWith(base) : host === base; },
  0x87: (v, x) => { const n = v.length; if ((n !== 4 && n !== 16) || (x.body.length !== 8 && x.body.length !== 32)) return undefined; return x.body.length === 2 * n && v.every((b, i) => ((b ^ x.body[i]) & x.body[n + i]) === 0); },
  0xa4: (v, x) => { const base = readName(x.der.kids[0]); return base.length <= v.length && canonical(v.slice(0, base.length)) === canonical(base); },
};
/** Whether a name is in a tree; undefined when that cannot be told. */
function inTree(tag, value, x) { try { return kTrees[tag]?.(value, x); } catch { return undefined; } }

// ---- revocation lists

const kScope = '2.5.29.28', kDelta = '2.5.29.27', kKeyId = '2.5.29.35', kReason = '2.5.29.21', kPoints = '2.5.29.31';
const yes = (d) => d !== undefined && d.body.length === 1 && d.body[0] !== 0;
class Crl {
  constructor(der) {
    const all = readDer(der), [tbs, algorithm, signature] = all.seq(3), f = tbs.seq(3, 7);
    let i = 0;
    if (f[0].tag === 2) i++;
    this.inner = f[i++].raw; this.algorithm = algorithm; this.signature = signature; this.tbs = tbs.raw;
    this.issuer = readName(f[i++]);
    this.from = readTime(f[i++]);
    this.hasEnd = f[i]?.tag === 0x17 || f[i]?.tag === 0x18;
    if (this.hasEnd) this.to = readTime(f[i++]);
    /** `odd`: something critical in it is not understood. `usable`: a list of its own, whose limits are known. */
    this.revoked = new Set(); this.odd = false; this.usable = true; this.scope = undefined; this.keyId = undefined;
    const eachOf = (list, take) => { for (const e of list) { const p = e.seq(2, 3); take(p[0].oid(), p.length > 2 && p[1].is(1).body[0] !== 0, p[p.length - 1]); } };
    if (f[i]?.tag === 0x30) for (const x of f[i++].kids) {
      const [serial, , more] = x.seq(2, 3);
      let taken = false; // from the list again
      if (more) eachOf(more.seq(), (oid, critical, value) => { if (critical) this.odd = true; if (oid === kReason) taken = readDer(value.octets()).body[0] === 8; });
      if (!taken) this.revoked.add(trim(serial.is(2).body).toString('hex'));
    }
    const seen = new Set();
    if (f[i]?.tag === 0xa0) eachOf(f[i].kids[0].seq(), (oid, critical, value) => {
      if (seen.has(oid)) this.usable = false;
      seen.add(oid);
      try {
        if (oid === kScope) this.scope = this.readScope(readDer(value.octets())); else if (oid === kKeyId) this.keyId = readKeyId(readDer(value.octets()));
        else if (oid === kDelta) this.usable = false; else if (critical) this.odd = true;
      } catch { this.usable = false; }
    });
  }
  /** For which certificates the list is. One for some reasons only, or of several authorities, is no use alone. */
  readScope(d) {
    const by = new Map(d.seq().map((x) => [x.tag, x])), users = yes(by.get(0x81)), authorities = yes(by.get(0x82)), attributes = yes(by.get(0x85));
    if (by.has(0x83) || yes(by.get(0x84)) || attributes || (users && authorities)) this.usable = false;
    return { users, authorities, point: by.get(0xa0)?.kids[0] };
  }
  /** Whether it says anything about a certificate: of the same authority, of its kind, and from where it says its list is. */
  covers(cert, issuer) {
    const { scope } = this;
    if (!this.usable || canonical(this.issuer) !== cert.issuerText || !issuer.isKeyOf(this.keyId)) return false;
    if (scope === undefined) return true;
    if (cert.ext(kConstraints)?.ca ? scope.users : scope.authorities) return false;
    if (scope.point === undefined) return true;
    const names = scope.point.tag === 0xa0 ? scope.point.kids.map((x) => x.raw.toString('hex')) : [];
    return (cert.ext(kPoints) ?? []).some((p) => !p.some((x) => x.tag === 0x81 || x.tag === 0xa2) &&
      p.every((x) => x.tag !== 0xa0 || (x.kids[0]?.tag === 0xa0 && x.kids[0].kids.some((n) => names.includes(n.raw.toString('hex'))))));
  }
}
function checkRevoked(cert, issuer, crls, fail) {
  const now = Date.now(), fits = crls.filter((c) => c.covers(cert, issuer));
  if (fits.length === 0) { fail('UNABLE_TO_GET_CRL'); return; }
  // one that is understood goes first, then one that counts now, then the newest, then the first
  const worth = (c) => (c.odd ? 0 : 2) + (c.from !== undefined && c.from.date <= now && (!c.hasEnd || (c.to !== undefined && c.to.date >= now)) ? 1 : 0);
  const crl = fits.reduce((a, b) => (worth(b) > worth(a) || (worth(b) === worth(a) && b.from?.date > a.from?.date) ? b : a));
  const key = issuer.keyOrNothing;
  if (!issuer.mayUse(2)) fail('KEYUSAGE_NO_CRL_SIGN');
  if (crl.from === undefined) fail('ERROR_IN_CRL_LAST_UPDATE_FIELD'); else if (crl.from.date > now) fail('CRL_NOT_YET_VALID');
  if (crl.hasEnd) { if (crl.to === undefined) fail('ERROR_IN_CRL_NEXT_UPDATE_FIELD'); else if (crl.to.date < now) fail('CRL_HAS_EXPIRED'); }
  if (key === undefined) fail('UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY'); else if (!crl.inner.equals(crl.algorithm.raw) || !verifySigned(crl.algorithm, key, crl.tbs, crl.signature)) fail('CRL_SIGNATURE_FAILURE');
  if (crl.odd) fail('UNHANDLED_CRITICAL_CRL_EXTENSION');
  if (crl.revoked.has(trim(cert.serialBytes).toString('hex'))) fail('CERT_REVOKED');
}

/** The certificates that were sent, each followed by its issuer, and on with those we have. */
function issuerChain(sent, trust) {
  const chain = [sent[0]], rest = sent.slice(1);
  for (;;) {
    const last = chain[chain.length - 1];
    if (selfSigned(last) || chain.length > 100) return chain;
    const i = rest.findIndex((c) => last.issuedBy(c)), next = i >= 0 ? rest.splice(i, 1)[0] : trust.issuerOf(last);
    if (next === undefined || chain.includes(next) || !last.issuedBy(next)) return chain;
    chain.push(next);
  }
}
module.exports = { verifyChain, errorOf, Crl, issuerChain, pickIssuer, selfSigned, strongKey };
