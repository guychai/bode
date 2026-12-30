'use strict';
// parsePKCS12: keys and certificates out of .p12 and .pfx files (RFC 7292).
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateObject } = require('internal/validators');
const { kEmptyObject } = require('internal/util');
const { cryptoError, osslError, bytesOf, getArrayBufferOrView, isBytes, hashInfo, wrap } = require('internal/crypto/util');
const { readDer } = require('internal/crypto/der');
const { readPkcs8, pbeDecrypt, roundsOf, pkcs12Kdf, hashIdOf, kPrf } = require('internal/crypto/keydata');
const { keyObject } = require('internal/crypto/keys');
const { Cert, fromChain } = require('internal/crypto/x509');

const kData = '1.2.840.113549.1.7.1', kEncrypted = '1.2.840.113549.1.7.6', kBag = '1.2.840.113549.1.12.10.1', kPbmac1 = '1.2.840.113549.1.5.14', kPbkdf2 = '1.2.840.113549.1.5.12', kLocalKeyId = '1.2.840.113549.1.9.21', kX509 = '1.2.840.113549.1.9.22.1';

/** The octets of an OCTET STRING under [0], explicitly or implicitly tagged, in one piece or in several. */
const joined = (d) => (d.constructed ? Buffer.concat(d.kids.map(joined)) : d.body);
/** The contents of a ContentInfo as bytes. An encrypted one is opened. */
function contentOf(info, pass) {
  const [type, content] = info.seq(2), oid = type.oid();
  if (oid === kData) return joined(content);
  if (oid !== kEncrypted) throw unsupported();
  const [, body] = content.kids[0].seq(2, 3), [, algorithm, data] = body.seq(3);
  return open(algorithm, joined(data), pass);
}
const unsupported = () => cryptoError('UNSUPPORTED_OPERATION', 'PKCS#12 bundle uses an unsupported algorithm; it may require the OpenSSL legacy provider');
function open(algorithm, data, pass) {
  try { return pbeDecrypt(algorithm, data, pass); } catch (e) { throw /unsupported/.test(e.message) ? unsupported() : e; }
}
function macFits(mac, data, pass) {
  const [info, salt, rounds] = mac.seq(2, 3), [algorithm, digest] = info.seq(2), want = digest.octets(), [id, params] = algorithm.seq(1, 2);
  let hash, key;
  if (id.oid() === kPbmac1) {
    const [kdf, scheme] = params.seq(2), [kdfId, kp] = kdf.seq(2), k = kp.seq(2, 4), prf = k.find((x, i) => i > 1 && x.tag === 0x30), length = k.find((x, i) => i > 1 && x.tag === 2);
    if (kdfId.oid() !== kPbkdf2) throw unsupported();
    hash = kPrf[scheme.seq(1, 2)[0].oid()];
    const by = prf === undefined ? 2 : kPrf[prf.kids[0].oid()];
    if (hash === undefined || by === undefined || length === undefined) throw unsupported();
    const size = length.num();
    if (size < 1 || size > 64) throw unsupported();
    key = wrap(sys.cryptoDerive(0, by, pass ?? Buffer.alloc(0), k[0].octets(), roundsOf(k[1]), size));
  } else {
    hash = hashIdOf(algorithm);
    key = pkcs12Kdf(hash, pass?.toString(), salt.octets(), rounds === undefined ? 1 : roundsOf(rounds), 3, hashInfo(hash).length);
  }
  const got = require('internal/crypto/hash').hmacDigest(hash, key, data);
  return got.length === want.length && sys.cryptoEqual(got, want);
}
/** Goes through bags and collects keys and certificates with their "local key ids". */
function collect(bags, pass, out) {
  for (const bag of bags.seq()) {
    const [type, value, attributes] = bag.seq(2, 3), [inner] = value.is(0xa0).kids, oid = type.oid();
    let id;
    for (const a of attributes?.is(0x31).kids ?? []) { const [name, set] = a.seq(2); if (name.oid() === kLocalKeyId) id = set.is(0x31).kids[0]?.octets(); }
    switch (oid) {
      case `${kBag}.1`: out.keys.push({ key: readPkcs8(inner), id }); break;
      case `${kBag}.2`: { const [algorithm, data] = inner.seq(2); out.keys.push({ key: readPkcs8(readDer(open(algorithm, data.octets(), pass))), id }); break; }
      case `${kBag}.3`: { const [kind, cert] = inner.seq(2); if (kind.oid() === kX509) out.certs.push({ cert: new Cert(Buffer.from(cert.is(0xa0).kids[0].octets()), true), id }); break; }
      case `${kBag}.6`: collect(inner, pass, out); break;
      default: break;
    }
  }
}
function readPkcs12(data, pass) {
  const invalid = () => cryptoError('OPERATION_FAILED', 'Input is not a valid PKCS#12 structure');
  let info, mac, safe;
  try {
    const [version, ...rest] = readDer(data).seq(2, 3);
    if (version.num() !== 3) throw invalid();
    [info, mac] = rest;
    if (info.seq(2)[0].oid() !== kData) throw invalid();
    safe = contentOf(info);
  } catch { throw invalid(); }
  // "no password" and "" are written differently, and files do not say which was meant
  const tries = pass === undefined || pass.length === 0 ? [undefined, Buffer.alloc(0)] : [pass];
  if (mac !== undefined) {
    pass = tries.find((p) => macFits(mac, safe, p));
    if (pass === undefined && !macFits(mac, safe, undefined)) throw osslError('PKCS12', 113, 'mac verify failure');
  } else pass = tries.at(-1);
  const out = { keys: [], certs: [] };
  for (const part of readDer(safe).seq()) collect(readDer(contentOf(part, pass)), pass, out);
  return out;
}
function parsePKCS12(bundle, options = kEmptyObject) {
  if (typeof bundle === 'string' || !isBytes(bundle)) throw new ERR_INVALID_ARG_TYPE('bundle', ['ArrayBuffer', 'TypedArray', 'DataView', 'Buffer'], bundle);
  validateObject(options, 'options');
  const { passphrase } = options;
  let pass;
  if (passphrase !== undefined) {
    pass = bytesOf(getArrayBufferOrView(passphrase, 'options.passphrase', 'utf8'));
    if (pass.includes(0)) throw new ERR_INVALID_ARG_VALUE('options.passphrase', passphrase, 'must not contain null bytes');
  }
  const { keys: [own], certs } = readPkcs12(bytesOf(bundle), pass);
  // the certificate of the key says so by its id, or by its public key
  const at = own === undefined ? -1 : certs.findIndex(({ cert, id }) => (own.id && id ? id.equals(own.id) : true) && cert.keyOrNothing?.equals(own.key.public));
  const [certificate] = at < 0 ? [] : certs.splice(at, 1), x509 = ({ cert }) => fromChain([cert]);
  return { privateKey: own === undefined ? null : keyObject(own.key), certificate: certificate === undefined ? null : x509(certificate), additionalCertificates: certs.map(x509) };
}
module.exports = { parsePKCS12, readPkcs12 };
