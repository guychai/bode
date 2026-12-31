'use strict';
// What a SecureContext holds: versions, suites, keys, certificates and whom to trust; the part that is C++ in Node.
const { codes: { ERR_INVALID_ARG_VALUE, ERR_TLS_INVALID_PROTOCOL_METHOD } } = require('internal/errors');
const { cryptoError, osslError, bytesOf, copyOf, Recent } = require('internal/crypto/util');
const { readKey, random, trim, bitLength } = require('internal/crypto/keydata');
const { readDer, pemBlocks } = require('internal/crypto/der');
const { Cert, certOf, readCertificate } = require('internal/crypto/x509');
const { parseCiphers, parseSuites, kDefaultSuites, sslConfigError } = require('internal/tls/ciphers');
const { parseGroups, kTwo } = require('internal/tls/groups');
const { parseSchemes } = require('internal/tls/schemes');
const { Crl, pickIssuer, selfSigned, strongKey } = require('internal/tls/verify');
const { sealTicket, openTicket } = require('internal/tls/session');
const { rootStore, checkExtra } = require('internal/tls/roots');

const kLabels = ['CERTIFICATE', 'X509 CERTIFICATE', 'TRUSTED CERTIFICATE'];
const bytes = (v) => (typeof v === 'string' ? Buffer.from(v) : bytesOf(v));

/** The certificates of a PEM text up to the first that cannot be read. Programs give the same text to every connection. */
function readAuthorities(data) {
  const r = [];
  for (const { der } of pemBlocks(data, kLabels)) try { r.push(certOf(der)); } catch { break; }
  return r;
}
const authorities = new Recent(512 * 1024);

/** Who is trusted: certificates given one by one, and perhaps the roots everybody has. */
class Trust {
  constructor() { this.own = []; this.useRoots = false; this.isOwn = false; this.crls = []; this.partial = false; this.known = undefined; }
  add(cert) { if (!this.own.some((c) => c === cert || c.raw.equals(cert.raw))) this.own.push(cert); }
  candidates(raw, name) { return [...this.own, ...(this.useRoots ? rootStore().find(raw, name) : [])]; }
  /** Whether this very certificate is trusted. */
  has(cert) { return this.own.some((c) => c.raw.equals(cert.raw)) || (this.useRoots && rootStore().find(cert.subjectRaw, cert.subject).some((c) => c.raw.equals(cert.raw))); }
  issuerOf(cert) { const list = this.candidates(cert.issuerRaw, cert.issuer), i = pickIssuer(cert, list); return i < 0 ? undefined : list[i]; }
  /** The names a client is told, to choose a certificate by. */
  names() { return this.own.map((c) => c.subjectRaw); }
  /** The rest of the chain of a certificate that came without. */
  completion(cert) {
    if (selfSigned(cert)) return [];
    // the same certificate is shown to all; which issuer is best can change with the time, and with the roots that a program puts in the place of the usual ones
    const now = Date.now(), { known } = this, roots = this.useRoots ? rootStore() : undefined;
    if (known !== undefined && known.cert === cert && known.trusted === this.own.length && known.roots === roots && Math.abs(now - known.time) < 10000) return known.list;
    const list = [];
    for (let last = cert; list.length < 100;) { const next = this.issuerOf(last); if (next === undefined || list.includes(next)) break; list.push(next); if (selfSigned(next)) break; last = next; }
    this.known = { cert, trusted: this.own.length, roots, time: now, list };
    return list;
  }
  /** This, without a certificate, for a connection that began with `base`: a context that only brings revocation lists changes nothing about who is trusted. */
  over(base) {
    if (this === base || this.isOwn) return this;
    const r = new Trust();
    Object.assign(r, { own: [...base.own, ...this.own], useRoots: base.useRoots, isOwn: base.isOwn, crls: [...base.crls, ...this.crls], partial: base.partial });
    return r;
  }
}

const kMethods = { __proto__: null, SSLv23: [undefined, 0x303], TLS: [0, 0x304], TLSv1: [0x301, 0x301], TLSv1_1: [0x302, 0x302], TLSv1_2: [0x303, 0x303] };
/** What a context knows beside its keys. It is kept where neither util.inspect() nor JSON looks. */
const kKnown = ['minProto', 'maxProto', 'optionBits', 'suites13', 'suites12', 'namesNever', 'level', 'groups', 'shares', 'schemes', 'trust', 'dh', 'sessionContext', 'timeout', 'compression', 'useTicketCallback', 'closed', 'last'];
class SecureContext {
  #known = { __proto__: null };
  // private keys and those of tickets: no getter leads to them, as inspect() can ask getters too
  #identities; #keys;
  /** The certificates and keys of a context, or of what a connection has put together from several. */
  static identitiesOf(x) { return #identities in x ? x.#identities : x.identities; }
  static {
    for (const name of kKnown) Object.defineProperty(this.prototype, name, { __proto__: null, configurable: true, get() { return this.#known[name]; }, set(v) { this.#known[name] = v; } });
  }
  init(method, min, max) {
    if (typeof method === 'string' && method !== '') {
      const m = /^(\w+?)(_client|_server)?_method$/.exec(method), known = m === null ? undefined : kMethods[m[1]];
      if (m !== null && (m[1] === 'SSLv2' || m[1] === 'SSLv3')) throw new ERR_TLS_INVALID_PROTOCOL_METHOD(`${m[1]} methods disabled`);
      if (known === undefined) throw new ERR_TLS_INVALID_PROTOCOL_METHOD(`Unknown method: ${method}`);
      min = known[0] ?? min; max = known[1];
    }
    this.minProto = min; this.maxProto = max; this.optionBits = 0;
    this.suites13 = kDefaultSuites; this.suites12 = []; this.namesNever = false; this.level = 2;
    this.setECDHCurve('auto');
    this.schemes = undefined; this.#identities = new Map(); this.trust = new Trust(); this.dh = undefined;
    this.sessionContext = Buffer.alloc(0); this.timeout = 7200; this.compression = [];
    this.#keys = random(48);
  }
  // versions, with what the options forbid taken away
  get options() { return this.optionBits; }
  get min() { let v = Math.max(this.minProto, 0x301); while (v < 0x304 && this.forbids(v)) v++; return Math.max(v, this.level > 0 ? 0x303 : 0x301); }
  get max() { let v = this.maxProto === 0 ? 0x304 : this.maxProto; while (v > 0x301 && this.forbids(v)) v--; return v; }
  forbids(v) { return (this.optionBits & [0x4000000, 0x10000000, 0x8000000, 0x20000000][v - 0x301]) !== 0; }
  setMinProto(v) { this.minProto = v; return true; }
  setMaxProto(v) { this.maxProto = v; return true; }
  getMinProto() { return this.minProto; }
  getMaxProto() { return this.maxProto; }
  setOptions(o) { this.optionBits = (this.optionBits | o) >>> 0; }

  /** Older suites that are named among those of TLS 1.3 come before the others. */
  setCipherSuites(text) { const { suites, never } = parseSuites(text); this.suites13 = suites.filter((s) => s.kx === 'any'); this.suites12 = suites.filter((s) => s.kx !== 'any'); this.namesNever = never; }
  setCiphers(text) {
    if (text === '') return;
    const { suites, level, never } = parseCiphers(text);
    this.namesNever ||= never;
    this.suites12 = [...new Set([...this.suites12, ...suites])];
    if (level !== undefined) this.level = level;
  }
  setSigalgs(text) { this.schemes = parseSchemes(text); }
  setECDHCurve(text) { const { groups, shares } = parseGroups(text); this.groups = groups; this.shares = shares; }

  // ---- keys and certificates

  setKey(pem, passphrase) {
    const key = readKey({ data: bytes(pem), format: 'pem', passphrase: Buffer.from(passphrase ?? '') }, true);
    this.putKey(key);
  }
  putKey(key) {
    const id = this.#identities.get(key.kind) ?? { chain: [] };
    if (id.cert !== undefined && !id.cert.keyOrNothing?.equals(key.public)) throw osslError('X509', 116, 'key values mismatch');
    this.#identities.set(key.kind, { ...id, key });
  }
  setCert(pem) {
    const data = bytes(pem), leaf = readCertificate(data), chain = [];
    const blocks = pemBlocks(data, kLabels);
    let next = blocks.next();
    while (!next.done && !(next = blocks.next()).done) chain.push(new Cert(copyOf(next.value.der), true));
    // one that is damaged is not left out in silence
    if (next.value !== undefined) throw osslError('PEM', ...next.value);
    this.putCert(leaf, chain);
  }
  putCert(cert, chain) {
    const { key } = cert;
    if (!strongKey(key, this.level)) throw sslConfigError(399, 'ee key too small');
    const old = this.#identities.get(key.kind)?.key;
    // a key that belongs to another certificate is dropped; the right one comes after
    this.#identities.set(key.kind, { cert, chain, key: old !== undefined && old.public.equals(key) ? old : undefined });
    this.last = key.kind;
    // With what the own certificates are signed is for the other side to judge.
    for (const c of chain) if (!strongKey(c.keyOrNothing, this.level)) { this.#identities.get(key.kind).chain = []; throw sslConfigError(397, 'ca key too small'); }
  }
  loadPKCS12(data, passphrase) {
    const b = bytes(data);
    if (b.length === 0 || b[0] !== 0x30) throw new Error('not enough data');
    let read;
    try { read = require('internal/crypto/pkcs12').readPkcs12(b, passphrase === undefined ? undefined : bytes(passphrase)); } catch (e) {
      if (e?.code === 'ERR_CRYPTO_UNSUPPORTED_OPERATION') throw cryptoError('UNSUPPORTED_OPERATION', 'Unsupported PKCS12 PFX data');
      throw e?.reason === 'mac verify failure' ? new Error(e.reason) : e;
    }
    const { keys: [own], certs } = read;
    if (own === undefined) throw cryptoError('OPERATION_FAILED', 'Unable to load private key from PFX data');
    const at = certs.findIndex(({ cert }) => cert.keyOrNothing?.equals(own.key.public));
    if (at < 0) throw cryptoError('OPERATION_FAILED', 'Unable to load certificate from PFX data');
    const [{ cert }] = certs.splice(at, 1);
    this.putCert(cert, certs.map((c) => c.cert));
    this.putKey(own.key);
    for (const c of certs) this.trust.add(c.cert);
  }
  getCertificate() { const c = this.#identities.get(this.last)?.cert; return c === undefined ? null : copyOf(c.raw); }
  getIssuer() {
    const id = this.#identities.get(this.last), c = id?.cert && (id.chain.find((x) => id.cert.issuedBy(x)) ?? this.trust.issuerOf(id.cert));
    return c === undefined ? null : copyOf(c.raw);
  }

  // ---- trust

  addCACert(pem) {
    this.trust.isOwn = true;
    for (const cert of authorities.of(bytes(pem), readAuthorities)) this.trust.add(cert);
  }
  useOwnCA() { this.trust.isOwn = true; }
  addRootCerts() { this.trust.useRoots = true; checkExtra(); }
  setAllowPartialTrustChain() { this.trust.partial = true; }
  addCRL(pem) {
    const data = bytes(pem), failed = () => cryptoError('OPERATION_FAILED', 'Failed to parse CRL'), list = [];
    try { for (const { der } of pemBlocks(data, ['X509 CRL'])) list.push(new Crl(copyOf(der))); } catch { throw failed(); }
    // a block that was passed over because it is broken must not go unnoticed: it says who is not to be trusted
    if (list.length === 0 || list.length !== (data.latin1Slice().match(/-----BEGIN X509 CRL-----/g)?.length ?? 0)) throw failed();
    this.trust.crls.push(...list);
  }

  // ---- Diffie-Hellman

  setDHParam(value) {
    if (value === true) { this.dh = 'auto'; return undefined; }
    let p, g;
    for (const { der } of pemBlocks(bytes(value), ['DH PARAMETERS', 'X9.42 DH PARAMETERS'])) { try { const k = readDer(der).seq(2, 5); p = copyOf(k[0].big()); g = copyOf(k[1].big()); } catch { /* as if there were none */ } break; }
    if (p === undefined || g === undefined) return undefined;
    const bits = bitLength(p);
    if (bits < 1024) throw new ERR_INVALID_ARG_VALUE('dhparam', undefined, 'DH parameter is less than 1024 bits');
    if (bits < 2048 && this.level > 1) throw sslConfigError(394, 'dh key too small');
    this.dh = { p: trim(p), g: trim(g) };
    return bits < 2048 ? 'DH parameter is less than 2048 bits' : undefined;
  }
  /** Prime and generator: with "auto" as strong as the key of the certificate, or without one as the cipher. */
  dhFor(id, suite) {
    if (this.dh !== 'auto') return this.dh;
    const bits = Math.max(id !== undefined ? id.key.bits : suite.bits === 256 ? 3072 : 2048, this.level > 2 ? 3072 : 0), { groupPrime } = require('internal/crypto/dh');
    return { p: groupPrime(bits >= 7680 ? 'modp18' : bits >= 4096 ? 'modp16' : bits >= 3072 ? 'modp15' : 'modp14'), g: kTwo };
  }

  // ---- sessions

  setSessionIdContext(text) { const b = Buffer.from(text); if (b.length > 32) throw sslConfigError(273, 'ssl session id context too long'); this.sessionContext = b; }
  setSessionTimeout(seconds) { this.timeout = seconds; }
  setTicketKeys(keys) { this.#keys = Buffer.from(bytesOf(keys)); return true; }
  getTicketKeys() { return Buffer.from(this.#keys); }
  enableTicketKeyCallback() { this.useTicketCallback = true; }
  get ticketCallback() { return this.useTicketCallback ? (...args) => this.onticketkeycallback(...args) : undefined; }
  sealTicket(session) { return sealTicket(this.#keys, session, this.ticketCallback); }
  openTicket(ticket) { return openTicket(this.#keys, ticket, this.ticketCallback); }
  /** `packed` has how many there are in its lowest byte, and then one number a byte. */
  setCertificateCompression(packed) {
    if (this.maxProto !== 0 && this.maxProto < 0x304) throw cryptoError('OPERATION_FAILED', 'certificateCompression requires TLSv1.3');
    this.compression = Array.from({ length: packed & 255 }, (_, i) => (packed >>> (8 * (i + 1))) & 255);
  }
  close() { this.#identities = new Map(); this.closed = true; }
  /** In Node a pointer for native addons. */
  get _external() { if (!(#known in this) || this.trust === undefined) throw new TypeError('Illegal invocation'); return undefined; }
}
// methods taken from it do not work on anything else
for (const name of Object.getOwnPropertyNames(SecureContext.prototype)) {
  const { value } = Object.getOwnPropertyDescriptor(SecureContext.prototype, name);
  if (name === 'constructor' || typeof value !== 'function') continue;
  SecureContext.prototype[name] = { [name](...args) { if (!(this instanceof SecureContext)) throw new TypeError('Illegal invocation'); return Reflect.apply(value, this, args); } }[name];
}
const { identitiesOf } = SecureContext;
delete SecureContext.identitiesOf;
module.exports = { SecureContext, Trust, identitiesOf };
