'use strict';
// node:tls. The protocol is bode's own (internal/tls/engine and what it uses): there is no OpenSSL below.
const net = require('net');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE, ERR_TLS_CERT_ALTNAME_FORMAT, ERR_TLS_CERT_ALTNAME_INVALID } } = require('internal/errors');
const { validateArray, validateString } = require('internal/validators');
const { getOption } = require('internal/options');
const { canonicalizeIP: canonicalIP } = require('internal/dns/cares');

exports.CLIENT_RENEG_LIMIT = 3;
exports.CLIENT_RENEG_WINDOW = 600; // seconds
const readDefaults = () => ({
  __proto__: null,
  DEFAULT_CIPHERS: getOption('--tls-cipher-list') || require('internal/crypto/constants').defaultCipherList,
  DEFAULT_ECDH_CURVE: 'auto',
  // of several flags the most permissive one counts
  DEFAULT_MIN_VERSION: ['v1.0', 'v1.1', 'v1.2', 'v1.3'].filter((v) => getOption(`--tls-min-${v}`)).map((v) => (v === 'v1.0' ? 'TLSv1' : `TLS${v}`))[0] ?? 'TLSv1.2',
  DEFAULT_MAX_VERSION: getOption('--tls-max-v1.2') && !getOption('--tls-max-v1.3') ? 'TLSv1.2' : 'TLSv1.3',
});
let defaults = readDefaults();
Object.assign(exports, defaults);
// what the program has set itself stays
require('internal/moment').holds({ renew() { const before = defaults; defaults = readDefaults(); for (const name in defaults) if (exports[name] === before[name]) exports[name] = defaults[name]; } });

let ciphers;
exports.getCiphers = () => [...(ciphers ??= require('internal/tls/ciphers').getCiphers())];
exports.getCertificateCompressionAlgorithms = () => ['zlib', 'brotli', 'zstd'];

// ---- certificates of authorities

const roots = () => require('internal/tls/roots');
Object.defineProperty(exports, 'rootCertificates', { __proto__: null, configurable: false, enumerable: true, get: function cacheBundledRootCertificates() { return roots().getCertificates('bundled'); } });
exports.getCACertificates = function getCACertificates(type = 'default') {
  validateString(type, 'type');
  if (!['default', 'bundled', 'system', 'extra'].includes(type)) throw new ERR_INVALID_ARG_VALUE('type', type);
  return roots().getCertificates(type);
};
exports.setDefaultCACertificates = function setDefaultCACertificates(certs) {
  validateArray(certs, 'certs');
  certs.forEach((c, i) => { if (typeof c !== 'string' && !ArrayBuffer.isView(c)) throw new ERR_INVALID_ARG_TYPE(`certs[${i}]`, ['string', 'ArrayBufferView'], c); });
  roots().setDefaults(certs);
};

// ---- ALPN: names, each after its length

function packProtocols(names) {
  return Buffer.concat(names.flatMap((name, i) => {
    const b = Buffer.from(name);
    if (b.length === 0) throw new ERR_INVALID_ARG_VALUE(`protocols[${i}]`, name, 'must be a non-empty string');
    if (b.length > 255) throw new ERR_OUT_OF_RANGE(`The byte length of the protocol at index ${i} exceeds the maximum length.`, '<= 255', b.length, true);
    return [Buffer.from([b.length]), b];
  }));
}
function checkPacked(b) {
  for (let at = 0; at < b.length; at += 1 + b[at]) {
    if (b[at] === 0) throw new ERR_INVALID_ARG_VALUE('ALPNProtocols', b, 'must not contain zero-length protocol');
    if (at + 1 + b[at] > b.length) throw new ERR_INVALID_ARG_VALUE('ALPNProtocols', b, 'contains truncated protocol');
  }
  return b;
}
exports.convertALPNProtocols = function convertALPNProtocols(protocols, out) {
  if (Array.isArray(protocols)) out.ALPNProtocols = packProtocols(protocols);
  // a copy: the bytes may change before they are sent
  else if (ArrayBuffer.isView(protocols)) out.ALPNProtocols = checkPacked(Buffer.from(Buffer.from(protocols.buffer, protocols.byteOffset, protocols.byteLength)));
};

// ---- whether a certificate is for a host

const withoutDot = (host) => host.replace(/[.]$/, '');
// only ASCII letters, whatever the locale
const labelsOf = (host) => withoutDot(host).replace(/[A-Z]/g, (c) => c.toLowerCase()).split('.');
/** `labels` against a name of the certificate, where a * may stand for a part of the first label. */
function matches(labels, pattern) {
  if (!pattern) return false;
  const parts = labelsOf(pattern);
  if (parts.length !== labels.length || parts.some((p) => p === '' || /[^\u0021-\u007F]/u.test(p))) return false;
  for (let i = 1; i < parts.length; i++) if (parts[i] !== labels[i]) return false;
  const first = parts[0], own = labels[0], pieces = first.split('*');
  if (pieces.length === 1 || first.includes('xn--')) return first === own;
  // one star, and not for all of a top-level domain
  if (pieces.length > 2 || parts.length <= 2) return false;
  const { 0: before, 1: after } = pieces;
  return before.length + after.length <= own.length && own.startsWith(before) && own.endsWith(after);
}
/** Names are separated by commas; those that contain one, or anything strange, are written in quotes as JSON. */
function splitAltNames(text) {
  if (!text.includes('"')) return text.split(', ');
  const r = [], quoted = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
  let name = '', comma = -1, quote = -1;
  // (each is looked for anew only when it was passed, or many names in quotes would take time by their square)
  for (let at = 0; at < text.length;) {
    if (comma < at) { comma = text.indexOf(',', at); if (comma === -1) comma = Infinity; }
    if (quote < at) { quote = text.indexOf('"', at); if (quote === -1) quote = Infinity; }
    if (quote < comma) {
      quoted.lastIndex = quote;
      const m = quoted.exec(text);
      if (m === null) throw new ERR_TLS_CERT_ALTNAME_FORMAT();
      name += text.slice(at, quote) + JSON.parse(m[0]);
      at = quote + m[0].length;
    } else if (comma !== Infinity) { r.push(name + text.slice(at, comma)); name = ''; at = comma + 2; } else { name += text.slice(at); at = text.length; }
  }
  r.push(name);
  return r;
}
exports.checkServerIdentity = function checkServerIdentity(hostname, cert) {
  const subject = cert.subject, altNames = cert.subjectaltname, dns = [], ips = [], failed = (reason) => new ERR_TLS_CERT_ALTNAME_INVALID(reason, host, cert);
  const ascii = require('internal/url').domainToASCII(`${hostname}`), host = withoutDot(`${hostname}`);
  const bare = host[0] === '[' && host.at(-1) === ']' && net.isIP(host.slice(1, -1)) === 6 ? host.slice(1, -1) : host, isIP = net.isIP(bare) !== 0;
  if (!isIP && /[\u0000\u0009\u000A\u000D\u0020#%/:<>?@[\]\\^|]/.test(host)) return failed('Host contains a forbidden host code point');
  if (altNames) {
    for (const n of splitAltNames(altNames)) {
      if (n.startsWith('DNS:')) dns.push(n.slice(4)); else if (n.startsWith('IP Address:')) ips.push(canonicalIP(n.slice(11)));
    }
  }
  if (!isIP && net.isIP(withoutDot(ascii)) !== 0) return failed('Host is a non-canonical IP address');
  if (isIP) return ips.includes(canonicalIP(bare)) ? undefined : failed(`IP: ${host} is not in the cert's list: ${ips.join(', ')}`);
  const labels = labelsOf(ascii), CN = subject?.CN;
  if (dns.length > 0) return dns.some((p) => matches(labels, p)) ? undefined : failed(`Host: ${host}. is not in the cert's altnames: ${altNames}`);
  if (!CN) return failed('Cert does not contain a DNS name');
  return (Array.isArray(CN) ? CN : [CN]).some((p) => matches(labels, p)) ? undefined : failed(`Host: ${host}. is not cert's CN: ${CN}`);
};

const { createSecureContext, SecureContext } = require('internal/tls/common');
const { TLSSocket, Server, createServer, connect } = require('internal/tls/socket');
Object.assign(exports, { createSecureContext, SecureContext, TLSSocket, Server, createServer, connect });
