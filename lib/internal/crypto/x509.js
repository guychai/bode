'use strict';
// X509Certificate: reading certificates, and checking them against names, keys and each other. Chains are not built or trusted here.
const { TextDecoder } = require('internal/encoding');
const { codes: { ERR_CRYPTO_INVALID_X509_CERTIFICATE, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_THIS } } = require('internal/errors');
const { validateBoolean, validateObject, validateString } = require('internal/validators');
const { customInspectSymbol, kEmptyObject, trimOf } = require('internal/util');
const { markTransferMode, kClone, kDeserialize } = require('internal/worker/js_transferable');
const { cryptoError, osslError, digest, bytesOf, copyOf, Recent } = require('internal/crypto/util');
const { readDer, endOfDer, readBer, tlv, isPadded, trim, wrongTag, asn1, pemBlocks, toPem, checkShape, kCertificate } = require('internal/crypto/der');
const { readSpki } = require('internal/crypto/keydata');
const { kAttributes, kSignatures, kAccess } = require('internal/crypto/oids');
const { isKeyObject, keyDataOf, keyObject } = require('internal/crypto/keys');
const { verifySigned, keyKindOf } = require('internal/crypto/signed');
const { nameOfJwk, findCurve } = require('internal/crypto/curves');
const { isView } = ArrayBuffer;

const colons = (b) => b.toString('hex').toUpperCase().replace(/..(?=.)/g, '$&:');

// ---- names

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** The text of an attribute's value; undefined for types that are none. */
function textOf(v) {
  switch (v.tag) {
    case 0x0c: return utf8.decode(v.body);
    case 0x12: case 0x13: case 0x14: case 0x16: case 0x1c: case 0x1e: return v.text();
    default: return undefined;
  }
}
/** The types OpenSSL lets into names. */
const kNameTags = [3, 0x30, 0x0c, 0x12, 0x13, 0x14, 0x16, 0x1c, 0x1e];
/** Name: a sequence of sets of { oid, tag, text, el }. */
function readName(d) {
  return d.seq().map((rdn) => rdn.is(0x31).kids.map((a) => {
    const [type, el] = a.seq(2);
    const { tag } = el, n = el.body.length;
    if (tag === 3) el.bits();
    if (!kNameTags.includes(tag)) throw wrongTag();
    if ((tag === 0x1e && n % 2) || (tag === 0x1c && n % 4)) throw asn1(tag === 0x1e ? 129 : 130, 'invalid string length');
    let text;
    try { text = textOf(el); } catch { throw asn1(134, 'invalid utf8string'); }
    return { oid: type.oid(), el, text };
  }));
}
/** For printing, what is no text is taken byte by byte. */
const printable = ({ el, text }) => text ?? (el.tag === 3 ? el.body.subarray(1) : el.raw).latin1Slice();
/** Text escaped as RFC 2253 wants it; with control characters as \XX if asked for. */
function escape2253(s, controls) {
  let r = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i], code = s.charCodeAt(i), last = i === s.length - 1;
    if (',+"\\<>;'.includes(c) || (c === ' ' && (i === 0 || last)) || (c === '#' && i === 0 && !last)) r += `\\${c}`;
    else if (controls && (code < 32 || code === 127)) r += `\\${code.toString(16).toUpperCase().padStart(2, '0')}`;
    else r += c;
  }
  return r;
}
const shortName = (oid) => kAttributes[oid] ?? oid;
const nameLines = (name) => name.filter((rdn) => rdn.length).map((rdn) => rdn.map((a) => `${shortName(a.oid)}=${escape2253(printable(a), true)}`).join(' + ')).join('\n');
/** As one line and backwards, for names within names. Values of unknown types are given in hex. */
const nameInside = (name) => name.toReversed().map((rdn) => rdn.toReversed().map((a) => `${shortName(a.oid)}=${kAttributes[a.oid] ? escape2253(printable(a), false) : `#${a.el.raw.toString('hex').toUpperCase()}`}`).join('+')).join(',');
function nameObject(name) {
  const r = { __proto__: null };
  for (const { oid, text } of name.flat()) {
    if (text === undefined) continue;
    const k = shortName(oid);
    if (r[k] === undefined) r[k] = text; else if (Array.isArray(r[k])) r[k].push(text); else r[k] = [r[k], text];
  }
  return r;
}
/** Names are the same when these are: letters of either case and any number of spaces count as equal. */
const canonical = (name) => JSON.stringify(name.map((rdn) => rdn.map(({ oid, el, text }) => [oid, text === undefined || el.tag === 0x12 ? el.raw.toString('hex') : trimOf(text, ' \t\n\v\f\r').replace(/[ \t-\r]+/g, ' ').replace(/[A-Z]+/g, (s) => s.toLowerCase())]).sort()));

/** A value for lists of names: quoted, as JSON does it, as soon as it could be taken for more than one. */
function altName(prefix, s, isUtf8 = false) {
  const plain = isUtf8 ? /^[^\x00-\x1f\x7f"\\,']*$/ : /^[ -~]*$/;
  if (plain.test(s) && !/["\\,']/.test(s)) return `${prefix}${s}`;
  const escaped = s.replace(/["\\]/g, '\\$&').replace(isUtf8 ? /[\x00-\x1f\x7f,]/g : /[^ -+\--~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `"${prefix}${escaped}"`;
}
const kOtherNames = { __proto__: null, '1.3.6.1.5.5.7.8.9': ['SmtpUTF8Mailbox', 0x0c], '1.3.6.1.5.5.7.8.5': ['XmppAddr', 0x0c], '1.3.6.1.5.5.7.8.7': ['SRVName', 0x16], '1.3.6.1.4.1.311.20.2.3': ['UPN', 0x0c], '1.3.6.1.5.5.7.8.8': ['NAIRealm', 0x0c] };
const latin1 = (b) => b.latin1Slice();
/** One GeneralName as [kind, value]. */
function generalName(d) {
  switch (d.tag) {
    case 0xa0: {
      const [type, value] = d.kids, known = kOtherNames[type.oid()], [v] = value.is(0xa0).kids;
      if (known === undefined || v.tag !== known[1]) return ['othername', '<unsupported>'];
      return ['othername', altName(`${known[0]}:`, v.tag === 0x0c ? v.body.toString() : latin1(v.body), v.tag === 0x0c)];
    }
    case 0x81: return ['email', altName('', latin1(d.body))];
    case 0x82: return ['DNS', altName('', latin1(d.body))];
    case 0xa3: return ['X400Name', '<unsupported>'];
    case 0xa4: return ['DirName', altName('', nameInside(readName(d.kids[0])), true)];
    case 0xa5: return ['EdiPartyName', '<unsupported>'];
    case 0x86: return ['URI', altName('', latin1(d.body))];
    case 0x87: {
      const b = d.body;
      if (b.length === 4) return ['IP Address', b.join('.')];
      if (b.length !== 16) return ['IP Address', `<invalid length=${b.length}>`];
      return ['IP Address', Array.from({ length: 8 }, (_, i) => b.readUInt16BE(2 * i).toString(16).toUpperCase()).join(':')];
    }
    case 0x88: return ['Registered ID', oidOf(d)];
    default: throw wrongTag();
  }
}
/** An implicitly tagged OBJECT IDENTIFIER. */
const oidOf = (d) => readDer(Buffer.concat([Buffer.from([6, d.body.length]), d.body])).oid();

// ---- times

const kMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A UTCTime or GeneralizedTime as { date, fraction }; undefined when there is no such time. */
function readTime(d) {
  const long = d.tag === 0x18, m = (long ? /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\.\d+)?(Z|([+-])(\d\d)(\d\d))$/ : /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)()(Z|([+-])(\d\d)(\d\d))$/).exec(latin1(d.body));
  if (m === null) return undefined;
  const [year, month, day, h, min, s] = m.slice(1, 7).map(Number), full = long ? year : year < 50 ? 2000 + year : 1900 + year;
  const date = new Date(0);
  date.setUTCFullYear(full, month - 1, day);
  if (month < 1 || month > 12 || day < 1 || date.getUTCMonth() !== month - 1 || h > 23 || min > 59 || s > 59) return undefined;
  date.setUTCHours(h, min, s);
  if (m[9]) { if (Number(m[10]) > 12 || Number(m[11]) > 59) return undefined; date.setTime(date.getTime() - (m[9] === '+' ? 1 : -1) * (Number(m[10]) * 60 + Number(m[11])) * 60000); }
  return { date, fraction: m[7] ?? '' };
}
function timeText(t) {
  if (t === undefined) return 'Bad time value';
  const { date: d, fraction } = t, two = (n) => String(n).padStart(2, '0');
  return `${kMonths[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}${fraction} ${d.getUTCFullYear()} GMT`;
}
const dateOf = (t) => (t === undefined ? new Date(NaN) : new Date(t.date));

// ---- the certificate

const kSan = '2.5.29.17', kInfoAccess = '1.3.6.1.5.5.7.1.1', kExtKeyUsage = '2.5.29.37', kConstraints = '2.5.29.19', kKeyUsage = '2.5.29.15', kSubjectKey = '2.5.29.14', kAuthorityKey = '2.5.29.35', kPoints = '2.5.29.31';
const list = (check) => (d) => { for (const x of d.seq()) check(x); return true; };
/** The extensions that must make sense for a certificate to be taken as an issuer, and how each is read. */
const kReaders = {
  __proto__: null,
  [kConstraints]: (d) => {
    const k = d.seq(), r = { ca: false };
    let i = 0;
    if (k[i]?.tag === 1) { if (k[i].body.length !== 1) throw wrongTag(); r.ca = k[i++].body[0] !== 0; }
    if (k[i] !== undefined) r.path = k[i++].int();
    if (i !== k.length) throw wrongTag();
    return r;
  },
  [kKeyUsage]: (d) => { const b = d.bits(); if (b.every((x) => x === 0)) throw wrongTag(); return b[0]; },
  [kExtKeyUsage]: (d) => d.seq().map((x) => x.oid()),
  '2.16.840.1.113730.1.1': (d) => d.bits(),
  [kSubjectKey]: (d) => d.octets(),
  [kAuthorityKey]: (d) => {
    const r = {};
    for (const x of d.seq()) if (x.tag === 0x80) r.key = x.body; else if (x.tag === 0xa1) r.issuer = x.kids; else if (x.tag === 0x82) r.serial = trim(x.body); else throw wrongTag();
    return r;
  },
  [kSan]: (d) => d.seq().map((x) => { generalName(x); return x; }),
  '2.5.29.18': list(generalName),
  [kPoints]: (d) => d.seq().map((x) => x.seq()),
  '2.5.29.30': list((x) => { if (x.tag !== 0xa0 && x.tag !== 0xa1) throw wrongTag(); x.kids.forEach((k) => k.seq(1, 3)); }),
  '1.3.6.1.5.5.7.1.14': (d) => d.seq(1, Infinity),
};
class Cert {
  /** der must be one certificate; what follows it is ignored unless strict. */
  constructor(der, strict = false) {
    checkShape(der, kCertificate);
    const all = readDer(der);
    if (strict && all.raw.length !== der.length) throw asn1(155, 'too long');
    const k = all.seq(3), [tbs, algorithm, signature] = k, f = tbs.seq(6, 10);
    this.raw = all.raw;
    this.tbs = tbs.raw;
    let i = 0;
    if (f[0].tag === 0xa0) { const [v] = f[i++].kids; if (v?.tag !== 2 || !isMinimal(v.body)) throw wrongTag(); this.versionBytes = v.body; }
    const [serial, inner, issuer, validity, subject, spki, ...more] = f.slice(i);
    if (spki === undefined) throw asn1(142, 'not enough data');
    if (!isMinimal(serial.is(2).body)) throw asn1(221, 'illegal padding');
    this.serialBytes = serial.body;
    this.innerAlgorithm = inner.raw;
    this.innerOid = inner.seq(1, 2)[0].oid();
    this.algorithm = algorithm;
    const [oid, parameters] = algorithm.seq(1, 2);
    this.algorithmOid = oid.oid();
    this.parameters = parameters?.raw;
    this.signature = signature.bits();
    this.signatureBits = signature;
    this.issuerRaw = issuer.raw;
    this.issuer = readName(issuer);
    this.subjectRaw = subject.raw;
    this.subject = readName(subject);
    const times = validity.seq(2);
    for (const t of times) { if (t.tag !== 0x17 && t.tag !== 0x18) throw wrongTag(); if (t.body.length < (t.tag === 0x17 ? 13 : 15)) throw asn1(t.tag === 0x17 ? 152 : 232, 'time value is too short'); }
    [this.from, this.to] = times.map(readTime);
    spki.seq(2)[1].bits();
    this.spki = spki;
    this.extensions = [];
    for (const x of more) if (x.tag === 0xa3) {
      for (const e of x.kids[0].seq()) {
        const p = e.seq(2, 3), critical = p.length > 2;
        if (critical && p[1].is(1).body.length !== 1) throw wrongTag();
        this.extensions.push({ oid: p[0].oid(), critical: critical && p[1].body[0] !== 0, value: p[critical ? 2 : 1].octets() });
      }
    } else if (x.tag !== 0x81 && x.tag !== 0x82) throw wrongTag();
  }
  /** The contents of an extension: undefined when it is not there, makes no sense, or is there twice. They are kept: users get copies. */
  ext(oid) {
    const seen = (this._exts ??= new Map());
    if (seen.has(oid)) return seen.get(oid);
    const all = this.extensions.filter((e) => e.oid === oid);
    let r;
    if (all.length === 1) try { r = kReaders[oid](readDer(all[0].value)); } catch { /* as if it were not there */ }
    seen.set(oid, r);
    return r;
  }
  /** The names in the form in which they are compared. */
  get issuerText() { return this._issuerText ??= canonical(this.issuer); }
  get subjectText() { return this._subjectText ??= canonical(this.subject); }
  /** Whether every extension that counts can be read. */
  get sound() {
    return this._sound ??= Object.keys(kReaders).every((oid) => { const n = this.extensions.filter((e) => e.oid === oid).length; return n === 0 || (n === 1 && this.ext(oid) !== undefined); }) &&
      // a proxy certificate is no authority and has no names of its own
      !(this.extensions.some((e) => e.oid === '1.3.6.1.5.5.7.1.14') && (this.ext(kConstraints)?.ca || this.ext(kSan)));
  }
  get ca() { return this.sound && (this.ext(kKeyUsage) ?? 4) & 4 ? this.ext(kConstraints)?.ca ?? false : false; }
  get version() { const b = this.versionBytes; return b === undefined ? 1 : b.length === 1 && b[0] <= 2 ? b[0] + 1 : undefined; }
  get serial() {
    const b = this.serialBytes;
    if (b.length === 1 && b[0] === 0) return '0';
    if (b[0] < 128) return trim(b).toString('hex').toUpperCase();
    const v = (1n << BigInt(8 * b.length)) - BigInt(`0x${b.toString('hex')}`), hex = v.toString(16).toUpperCase();
    return `-${hex.length % 2 ? '0' : ''}${hex}`;
  }
  /** Throws when the key is of no known kind or not valid. */
  get key() {
    if (this._key === undefined) try { this._key = readSpki(this.spki); } catch { this._key = null; }
    if (this._key === null) throw osslError('EVP', 114, 'decode error');
    return this._key;
  }
  get keyOrNothing() { try { return this.key; } catch { return undefined; } }
  /** The alternative names as text; false when there are some but they cannot be read. */
  get altNames() {
    const e = this.extensions.find((x) => x.oid === kSan);
    if (e === undefined) return undefined;
    try { return readDer(e.value).seq(1, Infinity).map((x) => generalName(x).join(':')).join(', '); } catch { return false; }
  }
  /** The descriptions of "authority information access" as [method, kind, value]. */
  get access() {
    const e = this.extensions.find((x) => x.oid === kInfoAccess);
    if (e === undefined) return undefined;
    try { return readDer(e.value).seq(1, Infinity).map((x) => { const [method, name] = x.seq(2), oid = method.oid(); return [kAccess[oid] ?? kAttributes[oid] ?? oid, ...generalName(name)]; }); } catch { return undefined; }
  }

  /** Whether issuer's certificate can have issued this one, by what they say; the signature is not looked at. */
  issuedBy(issuer) { return this.namesIssuer(issuer) && issuer.mayUse(4); }
  /** Whether the key is for this use, a bit of keyUsage; one without the extension is for all. */
  mayUse(bit) { const usage = this.ext(kKeyUsage); return usage === undefined || (usage & bit) !== 0; }
  /** As issuedBy(), when the issuer may not even be allowed to issue. */
  namesIssuer(issuer) {
    if (!this.sound || !issuer.sound || this.issuerText !== issuer.subjectText) return false;
    if (!issuer.isKeyOf(this.ext(kAuthorityKey))) return false;
    const key = issuer.keyOrNothing, kind = keyKindOf(this.innerOid);
    if (key === undefined || (key.kind !== kind && !(kind === 'rsa-pss' && key.kind === 'rsa'))) return false;
    return true;
  }
  /** Whether an identifier of the issuer's key, if there is one, means this certificate. */
  isKeyOf(id) {
    if (id === undefined) return true;
    const own = this.ext(kSubjectKey), dir = id.issuer?.find((x) => x.tag === 0xa4);
    return !(id.key && own && !id.key.equals(own)) && !(id.serial && !id.serial.equals(trim(this.serialBytes))) && !(dir && canonical(readName(dir.kids[0])) !== this.issuerText);
  }
  /** Whether the signature is that of key. A good one is remembered, as neither the certificate nor a key ever changes. */
  signedBy(key) {
    if (this._signer === key && key !== undefined) return true;
    if (!this.innerAlgorithm.equals(this.algorithm.raw) || !verifySigned(this.algorithm, key, this.tbs, this.signatureBits)) return false;
    this._signer = key;
    return true;
  }
}
/**
 * Certificates that were read lately, by their bytes: a server shows the same ones to every connection. What they say does not change; whether they are trusted, valid now
 * or revoked is asked anew each time.
 */
const recent = new Recent(64 * 1024), certOf = (der) => recent.of(der, (b) => new Cert(copyOf(b), true));
/** Whether an INTEGER has no more bytes than it needs. */
const isMinimal = (b) => b.length > 0 && !isPadded(b);

/**
 * A certificate that a program gives, which may be BER. As in OpenSSL it is DER from then on, but for the part that is signed, whose bytes stay as they were.
 * (What peers send in TLS has to be DER.)
 */
function certificateOf(data, strict = false) {
  const der = copyOf(data);
  if (endOfDer(der) >= 0) return new Cert(der, strict);
  const { tag, body, end } = readBer(der);
  if (strict && end !== der.length) throw asn1(155, 'too long');
  const cert = new Cert(tlv(tag, body), true), head = der[1] > 0x80 ? 2 + (der[1] & 0x7f) : 2, signed = der.subarray(head, readBer(der, head).end);
  const rest = body.subarray(readDer(body).raw.length);
  cert.raw = tlv(tag, signed, rest);
  cert.tbs = cert.raw.subarray(cert.raw.length - rest.length - signed.length, cert.raw.length - rest.length);
  return cert;
}
const kLabels = ['CERTIFICATE', 'X509 CERTIFICATE', 'TRUSTED CERTIFICATE'];
/** From PEM, or else DER; the error is that of PEM, as in Node. */
function readCertificate(data) {
  const text = data.latin1Slice(), begin = new RegExp(`^-----BEGIN (${kLabels.join('|')})-----[ \\t]*$`, 'm').exec(text.replace(/\r/g, ''));
  const pem = (number, reason) => osslError('PEM', number, reason);
  if (begin !== null) {
    const { value: block, done } = pemBlocks(data, kLabels).next(), rest = text.slice(text.indexOf(begin[0].trimEnd()));
    if (done) {
      if (!rest.includes(`-----END ${begin[1]}-----`)) throw pem(102, 'bad end line');
      if (/^-----BEGIN [^\n]*\n\s*-----END/.test(rest)) throw wrongTag();
      if (/^-----BEGIN [^\n]*\n(?!Proc-Type:)[^\n]*:/.test(rest)) throw pem(107, 'not proc type');
      throw pem(100, 'bad base64 decode');
    }
    if (Object.keys(block.headers).length) throw pem(107, 'not proc type');
    // a trusted certificate goes on with what OpenSSL thinks of it
    return certificateOf(block.der, block.label !== 'TRUSTED CERTIFICATE');
  }
  // (the head of one that is no text is looked for in its first bytes only)
  try { if (data[1] > 0x88) throw wrongTag(); return certificateOf(data); } catch { throw pem(108, 'no start line'); }
}

// ---- which names a certificate is for

const lower = (s) => s.replace(/[A-Z]+/g, (x) => x.toLowerCase());
/** Compares names of hosts, or the end of one when a leading dot asks for everything below. No name has a zero byte. */
function sameName(pattern, name, o) {
  if (o.below && pattern.length > name.length) {
    let i = 0;
    while (pattern.length - i > name.length && pattern[i] !== '\0' && !(o.singleLabelSubdomains && pattern[i] === '.')) i++;
    pattern = pattern.slice(i);
  }
  return pattern.length === name.length && !pattern.includes('\0') && lower(pattern) === lower(name);
}
/** Where the one * of a pattern is, or -1 when it has none that counts. */
function starOf(p, o) {
  const labels = p.split('.'), [first] = labels, at = first.indexOf('*');
  if (at < 0 || labels.length < 3 || p.indexOf('*', at + 1) >= 0) return -1;
  if (!o.partialWildcards && first !== '*') return -1;
  if (at !== 0 && at !== first.length - 1) return -1;
  if (/^xn--/i.test(first)) return -1;
  return labels.every((l, i) => (i === 0 ? /^[a-z0-9-]*\*?[a-z0-9-]*$/i : /^[a-z0-9-]+$/i).test(l) && l[0] !== '-' && !l.endsWith('-')) ? at : -1;
}
function hostMatches(pattern, name, o) {
  const star = !o.wildcards || (name.length > 1 && name[0] === '.') ? -1 : starOf(pattern, o);
  if (star < 0) return sameName(pattern, name, o);
  const before = pattern.slice(0, star), after = pattern.slice(star + 1);
  if (name.length < before.length + after.length) return false;
  if (!sameName(before, name.slice(0, star), {}) || !sameName(after, name.slice(name.length - after.length), {})) return false;
  const part = name.slice(star, name.length - after.length), whole = star === 0 && after[0] === '.';
  if (whole ? part.length === 0 : /^xn--/i.test(name)) return false;
  return part === '*' || (whole && o.multiLabelWildcards ? /^[a-z0-9.-]*$/i : /^[a-z0-9-]*$/i).test(part);
}
function emailMatches(a, b) { const at = Math.max(a.lastIndexOf('@'), b.lastIndexOf('@')); return a.length === b.length && (at < 1 ? a === b : a.slice(0, at) === b.slice(0, at) && lower(a.slice(at)) === lower(b.slice(at))); }
/** The name in the certificate that fits, or undefined. The subject counts only when there are no alternative names of that kind, unless told otherwise. */
function findName(cert, tag, oid, fits, o) {
  const names = cert.ext(kSan)?.filter((x) => x.tag === tag) ?? [];
  for (const x of names) { const s = latin1(x.body); if (s.length > 0 && fits(s)) return s; }
  if (oid === undefined || o.subject === 'never' || (names.length > 0 && o.subject !== 'always')) return undefined;
  for (const a of cert.subject.flat()) if (a.oid === oid) {
    if (a.text === undefined) throw cryptoError('OPERATION_FAILED');
    if (a.text.length > 0 && fits(a.text)) return a.text;
  }
  return undefined;
}
function checkOptions(options = kEmptyObject) {
  validateObject(options, 'options');
  const { subject = 'default', wildcards = true, partialWildcards = true, multiLabelWildcards = false, singleLabelSubdomains = false } = { ...options };
  const r = { subject, wildcards, partialWildcards, multiLabelWildcards, singleLabelSubdomains };
  validateString(subject, 'options.subject');
  for (const k of ['wildcards', 'partialWildcards', 'multiLabelWildcards', 'singleLabelSubdomains']) validateBoolean(r[k], `options.${k}`);
  if (subject !== 'default' && subject !== 'always' && subject !== 'never') throw new ERR_INVALID_ARG_VALUE('options.subject', subject);
  return r;
}
const noZero = (s, what) => { if (s.includes('\0')) throw new ERR_INVALID_ARG_VALUE(what, s); };

// ---- the class

let stateOf, isX509Certificate;
const kChain = Symbol('kChain');
/** Computes a property once. */
function once(self, key, compute) { const s = stateOf(self); if (!(key in s.seen)) s.seen[key] = compute(s.cert, self); return s.seen[key]; }
const inspected = (self, get) => { const v = get(stateOf(self).cert); if (v === undefined) throw new ERR_CRYPTO_INVALID_X509_CERTIFICATE('the certificate cannot be inspected'); return v; };
function structured(name, raw) {
  if (name.some((rdn) => rdn.length === 0)) return undefined;
  return { raw: copyOf(raw), rdns: name.map((rdn) => rdn.map(({ oid, text }) => (text === undefined ? { oid } : { oid, value: text }))) };
}
class X509Certificate {
  #state;
  constructor(buffer) {
    // certificates made in here come with [certificate, ...those that follow it]
    if (buffer?.[kChain] !== undefined) this.#state = { cert: buffer[kChain][0], next: buffer[kChain].slice(1), seen: { __proto__: null } };
    else {
      if (typeof buffer === 'string') buffer = Buffer.from(buffer);
      if (!isView(buffer)) throw new ERR_INVALID_ARG_TYPE('buffer', ['string', 'Buffer', 'TypedArray', 'DataView'], buffer);
      this.#state = { cert: readCertificate(bytesOf(buffer)), next: [], seen: { __proto__: null } };
    }
    markTransferMode(this, true, false);
  }
  static {
    isX509Certificate = (v) => v !== null && typeof v === 'object' && #state in v;
    stateOf = (v) => { if (!isX509Certificate(v)) throw new ERR_INVALID_THIS('X509Certificate'); return v.#state; };
  }
  [customInspectSymbol](depth, options) {
    if (depth < 0) return this;
    const shown = {};
    for (const k of kShown) shown[k] = Reflect.apply(kGetters[k], this, []);
    return `X509Certificate ${require('internal/inspect').inspect(shown, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
  }
  [kClone]() { return { data: getX509CertificateSnapshot(this), deserializeInfo: 'internal/crypto/x509:Cloned' }; }
  [kDeserialize](chain) { const [first, ...next] = chain.map((b) => certificateOf(b, true)); this.#state.cert = first; this.#state.next = next; }

  get subject() { return once(this, 'subject', (c) => nameLines(c.subject)); }
  get subjectAltName() { return once(this, 'subjectAltName', (c) => { const s = c.altNames; if (s === false) throw cryptoError('OPERATION_FAILED', 'Failed to format subject alternative name'); return s; }); }
  get issuer() { return once(this, 'issuer', (c) => nameLines(c.issuer)); }
  get issuerCertificate() { return once(this, 'issuerCertificate', () => { const { next } = stateOf(this); return next.length === 0 ? undefined : fromChain(next); }); }
  get infoAccess() { return once(this, 'infoAccess', (c) => c.access?.map(([method, kind, value]) => `${method} - ${kind}:${value}`).join('\n')); }
  get validFrom() { return once(this, 'validFrom', (c) => timeText(c.from)); }
  get validTo() { return once(this, 'validTo', (c) => timeText(c.to)); }
  get validFromDate() { return once(this, 'validFromDate', (c) => dateOf(c.from)); }
  get validToDate() { return once(this, 'validToDate', (c) => dateOf(c.to)); }
  get fingerprint() { return once(this, 'fingerprint', (c) => colons(digest(2, c.raw))); }
  get fingerprint256() { return once(this, 'fingerprint256', (c) => colons(digest(4, c.raw))); }
  get fingerprint512() { return once(this, 'fingerprint512', (c) => colons(digest(6, c.raw))); }
  get keyUsage() { return once(this, 'keyUsage', (c) => c.ext(kExtKeyUsage)?.slice()); }
  get serialNumber() { return once(this, 'serialNumber', (c) => c.serial); }
  get signatureAlgorithm() { return once(this, 'signatureAlgorithm', (c) => kSignatures[c.algorithmOid]); }
  get signatureAlgorithmOid() { return once(this, 'signatureAlgorithmOid', (c) => c.algorithmOid); }
  get version() { return inspected(this, (c) => c.version); }
  get subjectName() { return inspected(this, (c) => structured(c.subject, c.subjectRaw)); }
  get issuerName() { return inspected(this, (c) => structured(c.issuer, c.issuerRaw)); }
  get extensions() { return inspected(this, (c) => c.extensions.map(({ oid, critical, value }) => ({ oid, critical, value: copyOf(value) }))); }
  get tbs() { return inspected(this, (c) => copyOf(c.tbs)); }
  get signature() { return inspected(this, (c) => ({ algorithm: { oid: c.algorithmOid, ...(c.parameters && { parameters: copyOf(c.parameters) }) }, value: copyOf(c.signature) })); }
  get raw() { return once(this, 'raw', (c) => copyOf(c.raw)); }
  get publicKey() { return once(this, 'publicKey', (c) => keyObject(c.key)); }
  toString() { return once(this, 'pem', (c) => toPem('CERTIFICATE', c.raw)); }
  toJSON() { return once(this, 'pem', (c) => toPem('CERTIFICATE', c.raw)); }
  get ca() { return once(this, 'ca', (c) => c.ca); }

  checkHost(name, options) {
    const { cert } = stateOf(this);
    validateString(name, 'name');
    const o = checkOptions(options);
    noZero(name, 'name');
    o.below = name.length > 1 && name[0] === '.';
    return findName(cert, 0x82, '2.5.4.3', (s) => hostMatches(s, name, o), o);
  }
  checkEmail(email, options) {
    const { cert } = stateOf(this);
    validateString(email, 'email');
    const o = checkOptions(options);
    noZero(email, 'email');
    return findName(cert, 0x81, '1.2.840.113549.1.9.1', (s) => emailMatches(s, email), o) === undefined ? undefined : email;
  }
  checkIP(ip, options) {
    const { cert } = stateOf(this);
    validateString(ip, 'ip');
    const o = checkOptions(options), bytes = addressOf(ip);
    if (bytes === undefined) throw new ERR_INVALID_ARG_VALUE('ip', ip);
    return findName(cert, 0x87, undefined, (s) => s === latin1(bytes), o) === undefined ? undefined : ip;
  }
  checkIssued(otherCert) {
    const { cert } = stateOf(this);
    if (!isX509Certificate(otherCert)) throw new ERR_INVALID_ARG_TYPE('otherCert', 'X509Certificate', otherCert);
    return cert.issuedBy(stateOf(otherCert).cert);
  }
  checkPrivateKey(pkey) {
    const { cert } = stateOf(this);
    return cert.keyOrNothing?.equals(keyOf(pkey, 'private').public) ?? false;
  }
  verify(pkey) {
    const { cert } = stateOf(this);
    return cert.signedBy(keyOf(pkey, 'public'));
  }
  toLegacyObject() { return legacyObject(stateOf(this).cert); }
}
Object.defineProperty(X509Certificate.prototype, require('internal/options').kHostObject, { __proto__: null, value: true });
function keyOf(pkey, type) {
  if (!isKeyObject(pkey)) throw new ERR_INVALID_ARG_TYPE('pkey', 'KeyObject', pkey);
  const data = keyDataOf(pkey);
  if (data.type !== type) throw new ERR_INVALID_ARG_VALUE('pkey', pkey);
  return data;
}
/** The bytes of an address in text form. */
function addressOf(ip) {
  const { isIPv4, isIPv6 } = require('net');
  if (isIPv4(ip)) return Buffer.from(ip.split('.').map(Number));
  if (!isIPv6(ip) || ip.includes('%')) return undefined;
  const tail = /[^:]*\.[^:]*$/.exec(ip);
  if (tail !== null) { const [a, b, c, d] = tail[0].split('.').map(Number); ip = `${ip.slice(0, tail.index)}${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`; }
  const [head, rest] = ip.split('::').map((s) => (s === '' ? [] : s.split(':'))), groups = rest === undefined ? head : [...head, ...Array(8 - head.length - rest.length).fill('0'), ...rest];
  const r = Buffer.alloc(16);
  groups.forEach((g, i) => r.writeUInt16BE(parseInt(g, 16), 2 * i));
  return r;
}
function legacyObject(c) {
  const key = c.keyOrNothing, rsa = key?.n !== undefined, ec = key?.kind === 'ec', { access } = c;
  let infoAccess;
  if (access !== undefined) {
    infoAccess = { __proto__: null };
    for (const [method, kind, value] of access) (infoAccess[`${method} - ${kind}`] ??= []).push(value[0] === '"' ? JSON.parse(value) : value);
  }
  return {
    subject: nameObject(c.subject), issuer: nameObject(c.issuer),
    // names that cannot be read must not look like none: the subject would be used in their place
    subjectaltname: c.altNames === false ? 'DNS:' : c.altNames, infoAccess, ca: c.ca,
    modulus: rsa ? key.n.toString('hex').toUpperCase() : undefined, exponent: rsa ? `0x${BigInt(`0x${key.e.toString('hex')}`).toString(16).toUpperCase()}` : undefined,
    pubkey: rsa ? key.rsaPubkey() : ec ? key.point() : undefined, bits: rsa ? key.bits : ec ? findCurve(key.curve).orderBits : undefined,
    valid_from: timeText(c.from), valid_to: timeText(c.to),
    fingerprint: colons(digest(2, c.raw)), fingerprint256: colons(digest(4, c.raw)), fingerprint512: colons(digest(6, c.raw)),
    ext_key_usage: c.ext(kExtKeyUsage)?.slice(), serialNumber: c.serial, raw: copyOf(c.raw),
    asn1Curve: ec ? key.curve : undefined, nistCurve: ec && nameOfJwk[key.curve]?.startsWith('P-') ? nameOfJwk[key.curve] : undefined,
  };
}

const kShown = ['subject', 'subjectAltName', 'issuer', 'infoAccess', 'validFrom', 'validTo', 'validFromDate', 'validToDate', 'fingerprint', 'fingerprint256', 'fingerprint512', 'keyUsage', 'serialNumber', 'signatureAlgorithm', 'signatureAlgorithmOid'];
/** The getters as they were, for inspect(). */
const kGetters = { __proto__: null };
for (const k of kShown) kGetters[k] = Object.getOwnPropertyDescriptor(X509Certificate.prototype, k).get;

const fromChain = (chain) => new X509Certificate({ [kChain]: chain });
/** The certificate and those that came with it, in DER. */
function getX509CertificateSnapshot(certificate) {
  if (!isX509Certificate(certificate)) throw new ERR_INVALID_ARG_TYPE('certificate', 'X509Certificate', certificate);
  const { cert, next } = stateOf(certificate);
  return [cert, ...next].map((c) => copyOf(c.raw));
}
function createX509CertificateFromSnapshot(snapshot) {
  try {
    if (snapshot.length === 0) throw wrongTag();
    return fromChain(snapshot.map((b) => certificateOf(b, true)));
  } catch { throw cryptoError('OPERATION_FAILED'); }
}
/** The receiving end of a certificate on its way between threads. */
function Cloned() { return fromChain([]); }
Cloned.prototype = X509Certificate.prototype;

module.exports = { X509Certificate, isX509Certificate, getX509CertificateSnapshot, createX509CertificateFromSnapshot, Cloned, readCertificate, Cert, certOf, fromChain, legacyObject, readName, canonical, readTime, readKeyId: kReaders[kAuthorityKey] };
