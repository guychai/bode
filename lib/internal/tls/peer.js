'use strict';
// What both sides do about certificates: showing one's own, and reading, checking and holding the other to theirs.
const { Cert } = require('internal/crypto/x509');
const { copyOf } = require('internal/crypto/util');
const { identitiesOf } = require('internal/tls/context');
const schemes = require('internal/tls/schemes');
const { Reader, vec, u16, extension } = require('internal/tls/wire');
const { kAlert, SslError, illegal } = require('internal/tls/errors');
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

function readCerts(list) {
  if (list.length > 100) throw new SslError(kAlert.badCertificate, 0x80005, 'too many certificates');
  try { return list.map((der) => new Cert(copyOf(der), true)); } catch { throw new SslError(kAlert.badCertificate, 0x8000d, 'asn1 lib'); }
}
/** The certificates of a Certificate message of TLS 1.3, as { certs, stapled }. `asked`: whether a status was asked for. */
function readNewCertificate(body, context, asked) {
  const r = new Reader(body);
  if (!r.vec(1).equals(context)) throw new SslError(kAlert.illegalParameter, 268, 'wrong context');
  const all = r.sub(3), ders = [];
  let stapled;
  r.end();
  while (all.left > 0) {
    ders.push(all.vec(3, 1));
    for (const [id, data] of all.extensions()) {
      if (id !== 5 || !asked) throw new SslError(kAlert.unsupportedExtension, 217, 'unsolicited extension');
      const response = readStatus(data);
      if (ders.length === 1) stapled = response;
    }
    if (ders.length > 100) break;
  }
  return { certs: readCerts(ders), stapled };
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
  if (certs[0].keyOrNothing === undefined) throw new SslError(kAlert.badCertificate, 239, 'unable to find public key parameters');
}

// ---- signatures

const signedContent = (server, hash) => Buffer.concat([Buffer.alloc(64, 0x20), Buffer.from(`TLS 1.3, ${server ? 'server' : 'client'} CertificateVerify\0`), hash]);
const signNew = (c, scheme, key) => { return Buffer.concat([u16(scheme.id), vec(2, schemes.sign(scheme, key, signedContent(c.isServer, c.transcript())))]); };
/** The signature in a message, over `data`. In TLS 1.2 it says which scheme it is; it must be one that was offered. */
function checkSignature(c, r, data) {
  const { key } = c.peer[0];
  let scheme;
  if (c.version >= 0x303) {
    const id = r.uint(2);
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
  if (!schemes.verify(scheme, key, data, sig)) throw new SslError(kAlert.decryptError, 123, 'bad signature');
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
module.exports = { pickIdentity, shareSchemes, ownSchemes, chainOf, certificateBody, readCerts, readNewCertificate, readStatus, takePeer, signNew, checkSignature, checkNew, checkFinished, pack, unpack };
