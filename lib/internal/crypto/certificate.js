'use strict';
// SPKAC: a public key and a challenge signed by it, as <keygen> once sent them.
const { nativeError, bytesOf, getArrayBufferOrView } = require('internal/crypto/util');
const { readDer, toPem } = require('internal/crypto/der');
const { readSpki } = require('internal/crypto/keydata');
const { verifySigned } = require('internal/crypto/signed');

/** Its parts, or undefined when it is none. The base64 is one line; spaces around it do not matter. */
function readSpkac(data) {
  const text = data.latin1Slice().trim();
  if (text === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4) return undefined;
  try {
    const [body, algorithm, signature] = readDer(Buffer.from(text, 'base64')).seq(3), [spki, challenge] = body.seq(2);
    return { signed: body.raw, algorithm, signature: signature.bits(), key: readSpki(spki), challenge: Buffer.from(challenge.is(0x16).body) };
  } catch { return undefined; }
}
const reader = (none, get) => (spkac, encoding) => {
  const data = bytesOf(getArrayBufferOrView(spkac, 'spkac', encoding));
  if (data.length === 0) return '';
  if (data.length > 0x7fffffff) throw nativeError(RangeError, 'ERR_OUT_OF_RANGE', 'spkac is too large');
  const parts = readSpkac(data);
  return parts === undefined ? none : get(parts);
};
const verify = reader(false, ({ algorithm, key, signed, signature }) => verifySigned(algorithm, key, signed, signature));
const publicKey = reader('', ({ key }) => Buffer.from(toPem('PUBLIC KEY', key.spki())));
const challengeOf = reader('', ({ challenge }) => challenge);
function verifySpkac(spkac, encoding) { return verify(spkac, encoding); }
function exportPublicKey(spkac, encoding) { return publicKey(spkac, encoding); }
function exportChallenge(spkac, encoding) { return challengeOf(spkac, encoding); }

function Certificate() { if (!(this instanceof Certificate)) return new Certificate(); }
Object.assign(Certificate.prototype, { verifySpkac, exportPublicKey, exportChallenge });
Object.assign(Certificate, { exportChallenge, exportPublicKey, verifySpkac });
module.exports = Certificate;
