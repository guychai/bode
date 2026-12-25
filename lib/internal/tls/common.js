'use strict';
// Secure contexts as JavaScript sees them: the options of tls.createSecureContext(), checked and put to use.
const tls = require('tls');
const { codes: { ERR_CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_TLS_INVALID_PROTOCOL_VERSION, ERR_TLS_PROTOCOL_VERSION_CONFLICT } } = require('internal/errors');
const { validateArray, validateBuffer, validateInt32, validateInteger, validateObject, validateString } = require('internal/validators');
const { SecureContext: Context } = require('internal/tls/context');

const kVersions = { __proto__: null, 'TLSv1': 0x301, 'TLSv1.1': 0x302, 'TLSv1.2': 0x303, 'TLSv1.3': 0x304 };
const kPreferServer = 0x400000;
const kCompressions = ['zlib', 'brotli', 'zstd'];
function versionOf(which, v, byDefault) {
  v ??= byDefault;
  const n = typeof v === 'string' ? kVersions[v] : undefined;
  if (n === undefined) throw new ERR_TLS_INVALID_PROTOCOL_VERSION(v, which);
  return n;
}

function SecureContext(secureProtocol, secureOptions, minVersion, maxVersion) {
  if (!(this instanceof SecureContext)) return new SecureContext(secureProtocol, secureOptions, minVersion, maxVersion);
  if (secureProtocol) for (const v of [minVersion, maxVersion]) if (v != null) throw new ERR_TLS_PROTOCOL_VERSION_CONFLICT(v, secureProtocol);
  const min = versionOf('minimum', minVersion, tls.DEFAULT_MIN_VERSION), max = versionOf('maximum', maxVersion, tls.DEFAULT_MAX_VERSION);
  this.context = new Context();
  this.context.init(secureProtocol, min, max);
  if (secureOptions) { validateInteger(secureOptions, 'secureOptions'); this.context.setOptions(secureOptions); }
}

function createSecureContext(options) {
  options ||= {};
  let { secureOptions } = options;
  if (options.honorCipherOrder) secureOptions |= kPreferServer;
  const c = new SecureContext(options.secureProtocol, secureOptions, options.minVersion, options.maxVersion);
  configure(c.context, options);
  if (options.singleUse) c.singleUse = true;
  return c;
}

const listOf = (v) => (Array.isArray(v) ? v : [v]);
const has = (v) => v !== undefined && v !== null;
function checkPem(name, value) { if (typeof value !== 'string' && !ArrayBuffer.isView(value)) throw new ERR_INVALID_ARG_TYPE(name, ['string', 'Buffer', 'TypedArray', 'DataView'], value); }

/** The order of all this shows in which of several mistakes is reported. */
function configure(context, options) {
  validateObject(options, 'options');
  const { ca, cert, key, passphrase, pfx, sigalgs, dhparam, crl, ticketKeys, sessionTimeout, certificateCompression, ciphers = tls.DEFAULT_CIPHERS, ecdhCurve = tls.DEFAULT_ECDH_CURVE || 'auto' } = options;
  if (ciphers !== null) validateString(ciphers, 'options.ciphers');
  setSuites(context, ciphers || tls.DEFAULT_CIPHERS);

  if (ca) {
    for (const c of listOf(ca)) { checkPem('options.ca', c); context.addCACert(c); }
    context.useOwnCA();
  } else context.addRootCerts();
  if (options.allowPartialTrustChain) context.setAllowPartialTrustChain();
  if (cert) for (const c of listOf(cert)) { checkPem('options.cert', c); context.setCert(c); }
  if (key) {
    for (const k of listOf(key)) {
      const parts = Array.isArray(key) ? k : undefined, pem = parts?.pem !== undefined ? parts.pem : k, pass = parts?.passphrase !== undefined ? parts.passphrase : passphrase;
      checkPem('options.key', pem);
      if (has(pass)) validateString(pass, 'options.passphrase');
      context.setKey(pem, pass);
    }
  }
  if (has(certificateCompression)) setCompression(context, certificateCompression);
  if (has(sigalgs)) {
    validateString(sigalgs, 'options.sigalgs');
    if (sigalgs === '') throw new ERR_INVALID_ARG_VALUE('options.sigalgs', sigalgs);
    context.setSigalgs(sigalgs);
  }
  if (has(options.privateKeyIdentifier)) refuseEngineKey(options);
  validateString(ecdhCurve, 'options.ecdhCurve');
  context.setECDHCurve(ecdhCurve);
  if (has(dhparam)) {
    checkPem('options.dhparam', dhparam);
    const warning = context.setDHParam(dhparam === 'auto' || dhparam);
    if (warning) process.emitWarning(warning, 'SecurityWarning');
  }
  if (has(crl)) for (const c of listOf(crl)) { checkPem('options.crl', c); context.addCRL(c); }
  if (has(options.sessionIdContext)) { validateString(options.sessionIdContext, 'options.sessionIdContext'); context.setSessionIdContext(options.sessionIdContext); }
  if (has(pfx)) {
    const { toBuf } = require('internal/crypto/util');
    for (const p of listOf(pfx)) {
      const pass = (Array.isArray(pfx) && p.passphrase) || passphrase;
      context.loadPKCS12(toBuf((Array.isArray(pfx) && p.buf) || p), has(pass) && (Array.isArray(pfx) || pass) ? toBuf(pass) : undefined);
    }
  }
  if (typeof options.clientCertEngine === 'string') throw new ERR_CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED();
  else if (has(options.clientCertEngine)) throw new ERR_INVALID_ARG_TYPE('options.clientCertEngine', ['string', 'null', 'undefined'], options.clientCertEngine);
  if (has(ticketKeys)) {
    validateBuffer(ticketKeys, 'options.ticketKeys');
    if (ticketKeys.byteLength !== 48) throw new ERR_INVALID_ARG_VALUE('options.ticketKeys', ticketKeys.byteLength, 'must be exactly 48 bytes');
    context.setTicketKeys(ticketKeys);
  }
  if (has(sessionTimeout)) { validateInt32(sessionTimeout, 'options.sessionTimeout', 0); context.setSessionTimeout(sessionTimeout | 0); }
}
/** One list names the suites of TLS 1.3 and of the versions before; those of 1.3 begin with TLS_. */
function setSuites(context, text) {
  const all = text.split(':').filter((c) => c !== ''), isNew = (c) => /^!?TLS_/.test(c);
  const suites = all.filter(isNew).join(':'), ciphers = all.filter((c) => !isNew(c)).join(':');
  if (suites === '' && ciphers === '') throw new ERR_INVALID_ARG_VALUE('options.ciphers', text.split(':'));
  if (suites !== '') context.setCipherSuites(suites);
  context.setCiphers(ciphers);
  // without a suite for them the older versions are out of the question
  if (ciphers === '' && context.getMinProto() < 0x304 && context.getMaxProto() > 0x303) context.setMinProto(0x304);
}
function setCompression(context, names) {
  validateArray(names, 'options.certificateCompression');
  if (names.length === 0) return;
  if (names.length > 3) throw new ERR_INVALID_ARG_VALUE('options.certificateCompression', names, 'can specify at most 3 algorithms');
  let packed = names.length;
  names.forEach((name, i) => {
    const id = kCompressions.indexOf(name) + 1;
    if (id === 0) throw new ERR_INVALID_ARG_VALUE(`options.certificateCompression[${i}]`, name, "must be 'zlib', 'brotli', or 'zstd'");
    packed |= id << (8 * (i + 1));
  });
  context.setCertificateCompression(packed);
}
/** Keys that stay inside an engine of OpenSSL: there are no engines here. */
function refuseEngineKey({ privateKeyIdentifier: id, privateKeyEngine: engine, key }) {
  if (!has(engine)) throw new ERR_INVALID_ARG_VALUE('options.privateKeyEngine', engine);
  if (key) throw new ERR_INVALID_ARG_VALUE('options.privateKeyIdentifier', id);
  if (typeof id !== 'string') throw new ERR_INVALID_ARG_TYPE('options.privateKeyIdentifier', ['string', 'null', 'undefined'], id);
  if (typeof engine !== 'string') throw new ERR_INVALID_ARG_TYPE('options.privateKeyEngine', ['string', 'null', 'undefined'], engine);
  throw new ERR_CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED();
}

/** A certificate as an object whose infoAccess is still text gets lists by method in its place. */
function translatePeerCertificate(c) {
  if (!c) return null;
  if (c.issuerCertificate != null && c.issuerCertificate !== c) c.issuerCertificate = translatePeerCertificate(c.issuerCertificate);
  if (typeof c.infoAccess === 'string') {
    const lists = { __proto__: null };
    for (const { 1: key, 2: value } of c.infoAccess.matchAll(/([^\n:]*):([^\n]*)(?:\n|$)/g)) (lists[key] ??= []).push(value[0] === '"' ? JSON.parse(value) : value);
    c.infoAccess = lists;
  }
  return c;
}
module.exports = { SecureContext, createSecureContext, translatePeerCertificate };
