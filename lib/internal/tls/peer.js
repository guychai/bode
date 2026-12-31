'use strict';
// What both sides do about certificates: showing one's own, and reading, checking and holding the other to theirs.
const { certOf } = require('internal/crypto/x509');
const { copyOf } = require('internal/crypto/util');
const { identitiesOf } = require('internal/tls/context');
const schemes = require('internal/tls/schemes');
const { Reader, kIn, vec, u16, extension } = require('internal/tls/wire');
const { kAlert, SslError, decodeError, badExtension, illegal, innerError } = require('internal/tls/errors');
const { verifyChain } = require('internal/tls/verify');

/** Of the schemes both sides know, in the order that counts here, the first that one of our keys can do. */
function pickIdentity(c, shared, accept = () => true) {
  for (const scheme of shared) for (const id of identitiesOf(c.identity).values()) if (id.key !== undefined && id.cert !== undefined && schemes.fits(scheme, id.key, c.version) && accept(id)) return { id, scheme };
  return undefined;
}
/** The schemes of a list of numbers that we also allow. Whose order counts is up to SSL_OP_CIPHER_SERVER_PREFERENCE. */
function shareSchemes(c, theirs) {
  const own = schemes.schemesOf(c.context);
  return c.options & 0x400000 ? own.filter((s) => theirs.includes(s.id)) : theirs.map((id) => own.find((s) => s.id === id)).filter((s) => s !== undefined);
}
/** What we ask the other side to sign with. */
const ownSchemes = (c) => schemes.schemesOf(c.context).filter((s) => (c.max >= 0x304 || !s.new) && (c.min < 0x304 || !s.weak));

/** The chain that is sent for an identity: as given, or completed from the trusted certificates. */
const chainOf = (c, id) => [id.cert, ...(id.chain.length > 0 ? id.chain : c.identity.trust.completion(id.cert))];
/** A Certificate message of TLS 1.3. */
function certificateBody(c, id, context, stapled) {
  const entries = id === undefined ? [] : chainOf(c, id).map((cert, i) => Buffer.concat([vec(3, cert.raw), vec(2, ...(i === 0 && stapled ? [extension(5, Buffer.from([1]), vec(3, stapled))] : []))]));
  return Buffer.concat([vec(1, context), vec(3, ...entries)]);
}

const badCertLength = () => new SslError(kAlert.decodeError, 135, 'cert length mismatch');
/** The next certificate of a list; no more than `kMostCerts` are taken. A certificate is looked at before what follows it. */
const kMostCerts = 100;
function readCert(all, certs, alert) {
  if (certs.length === kMostCerts) throw new SslError(kAlert.badCertificate, 0x80005, 'too many certificates');
  all.bad = badCertLength;
  const der = all.vec(3, 1);
  try { certs.push(certOf(der)); } catch { throw new SslError(alert, 0x8000d, 'asn1 lib'); }
}
/** The one that a session keeps. */
const keptCert = (der) => { const certs = []; readCert(new Reader(vec(3, der)), certs, kAlert.badCertificate); return certs; };
/** The certificates of a Certificate message up to TLS 1.2. */
function readOldCertificate(body, alert) {
  const r = new Reader(body), all = r.sub(3), certs = [];
  r.end();
  while (all.left > 0) readCert(all, certs, alert);
  return certs;
}
const badLength = () => new SslError(kAlert.decodeError, 271, 'bad length');
/** The certificates of a Certificate message of TLS 1.3, as { certs, stapled }. `asked`: whether a status was asked for. */
function readNewCertificate(body, context, asked, alert) {
  const r = new Reader(body), sent = new Set(asked ? [5] : []);
  if (!r.vec(1).equals(context)) throw new SslError(kAlert.decodeError, 282, 'invalid context');
  const all = r.sub(3), certs = [];
  let stapled;
  r.end();
  while (all.left > 0) {
    readCert(all, certs, alert);
    all.bad = badLength;
    if (all.left < 2) throw badLength();
    for (const data of all.extensions(kIn.certificate, sent).values()) {
      const response = readStatus(data);
      if (certs.length === 1) stapled = response;
    }
  }
  return { certs, stapled };
}
function readStatus(data) {
  const r = new Reader(data);
  if (r.uint(1) !== 1) throw new SslError(kAlert.decodeError, 329, 'unsupported status type');
  const response = r.vec(3, 1);
  r.end();
  return copyOf(response);
}
/** Takes the chain of the other side. What is wrong with it is noted, not thrown: whether to go on is for the owner to say. */
function takePeer(c, certs) {
  c.peer = certs;
  const { error, chain } = verifyChain(certs, c.identity.trust, c.isServer ? 'client' : 'server', c.context.level);
  c.verify = error;
  c.verifiedChain = chain;
  // a key that cannot be read cannot sign
  if (certs[0].keyOrNothing === undefined) throw innerError(c.isServer ? kAlert.handshakeFailure : kAlert.internalError, 'digital envelope routines', 114, 'decode error');
}

// ---- signatures

const signedContent = (server, hash) => Buffer.concat([Buffer.alloc(64, 0x20), Buffer.from(`TLS 1.3, ${server ? 'server' : 'client'} CertificateVerify\0`), hash]);
const signNew = (c, scheme, key) => { return Buffer.concat([u16(scheme.id), vec(2, schemes.sign(scheme, key, signedContent(c.isServer, c.transcript())))]); };
const badPacket = () => new SslError(kAlert.decodeError, 115, 'bad packet');
/** The signature in a message, over `data`. In TLS 1.2 it says which scheme it is; it must be one that was offered. */
function checkSignature(c, r, data, bad = badPacket) {
  const { key } = c.peer[0];
  let scheme;
  if (c.version >= 0x303) {
    r.bad = bad;
    const id = r.uint(2);
    r.bad = decodeError;
    scheme = schemes.byId.get(id);
    if (scheme === undefined || !ownSchemes(c).includes(scheme) || !schemes.fits(scheme, key, c.version)) throw illegal(370, 'wrong signature type');
  } else {
    scheme = schemes.oldScheme(key);
    if (scheme === undefined) throw illegal(370, 'wrong signature type');
  }
  // up to TLS 1.2 the curve of a key has to be one of those agreed on, like the others
  if (c.version < 0x304 && key.kind === 'ec' && !c.context.groups.some((g) => !g.new && g.name === key.curve)) throw illegal(378, 'wrong curve');
  const sig = r.vec(2);
  r.end();
  if (!schemes.verify(scheme, key, data, sig)) throw schemes.whyNot(scheme, key, sig);
  c.peerScheme = scheme;
}
const checkNew = (c, body) => checkSignature(c, new Reader(body), signedContent(!c.isServer, c.transcript()));

/** Compares what a Finished message says with what it should say. */
function checkFinished(c, body, want) {
  if (body.length !== want.length) throw new SslError(kAlert.decodeError, 111, 'bad digest length');
  if (!sys.cryptoEqual(body, want)) throw new SslError(kAlert.decryptError, 149, 'digest check failed');
}

// ---- compressed certificates (RFC 8879)

const kPackers = { __proto__: null, 1: ['deflateSync', 'inflateSync'], 2: ['brotliCompressSync', 'brotliDecompressSync'], 3: ['zstdCompressSync', 'zstdDecompressSync'] };
const pack = (algorithm, body) => require('zlib')[kPackers[algorithm][0]](body);
function unpack(c, body) {
  const r = new Reader(body), algorithm = r.uint(2), n = r.uint(3), data = r.vec(3, 1);
  r.end();
  if (!c.context.compression.includes(algorithm)) throw illegal(337, 'bad compression algorithm');
  if (n > 131072) throw new SslError(kAlert.badCertificate, 152, 'excessive message size');
  let out;
  try { out = require('zlib')[kPackers[algorithm][1]](data, { maxOutputLength: Math.max(n, 1) }); } catch { /* said below */ }
  if (out === undefined || out.length !== n) throw new SslError(kAlert.badCertificate, 107, 'bad decompression');
  return out;
}
module.exports = { pickIdentity, shareSchemes, ownSchemes, chainOf, certificateBody, keptCert, readOldCertificate, readNewCertificate, readStatus, takePeer, signNew, checkSignature, checkNew, checkFinished, pack, unpack };
