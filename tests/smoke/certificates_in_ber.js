// Certificates in BER, with open-ended or longer lengths and strings in pieces: read as by OpenSSL, which makes DER of them, but for the part that is signed.
const { X509Certificate, createHash } = require('crypto'), fs = require('fs'), path = require('path'), tls = require('tls');
const pem = fs.readFileSync(path.join(__dirname, 'certs/root.pem')), der = new X509Certificate(pem).raw;
const end = Buffer.alloc(2), join = (...parts) => Buffer.concat(parts), open = (tag, ...parts) => join(Buffer.from([tag, 0x80]), ...parts, end);
const long = (tag, body) => join(Buffer.from([tag, 0x83, 0, body.length >> 8, body.length & 255]), body);
/** The element at a place: its contents, all of it, and where the next one is. */
function read(b, at = 0) {
  let n = b[at + 1], head = 2;
  if (n & 128) { const k = n & 127; n = b.readUIntBE(at + 2, k); head += k; }
  return { body: b.subarray(at + head, at + head + n), all: b.subarray(at, at + head + n), next: at + head + n };
}
const { body } = read(der), signed = read(body), algorithm = read(body, signed.next), signature = read(body, algorithm.next);
/** All that is constructed, in another form. */
function all(b, form) {
  const out = [];
  for (let at = 0; at < b.length;) { const e = read(b, at); out.push(b[at] & 0x20 ? form(b[at], all(e.body, form)) : e.all); at = e.next; }
  return join(...out);
}
const tell = (f) => { try { return f(); } catch (e) { return `${e.code} ${e.message}`; } };
const hash = (b) => createHash('sha256').update(b).digest('hex').slice(0, 12);
const cases = {
  'DER': der,
  'open-ended': open(0x30, body),
  'open-ended, and more behind it': join(open(0x30, body), der),
  'open-ended without its end': open(0x30, body).subarray(0, -2),
  'open-ended with half of its end': open(0x30, body).subarray(0, -1),
  'a longer length': long(0x30, body),
  'a length of eight bytes': join(Buffer.from([0x30, 0x88, 0, 0, 0, 0, 0, 0]), der.subarray(2)),
  'a length of nine bytes': join(Buffer.from([0x30, 0x89, 0, 0, 0, 0, 0, 0, 0]), der.subarray(2)),
  'the signed part open-ended': open(0x30, open(0x30, signed.body), algorithm.all, signature.all),
  'the algorithm open-ended': open(0x30, signed.all, open(0x30, algorithm.body), signature.all),
  'the signature in a piece': open(0x30, signed.all, algorithm.all, open(0x23, signature.all)),
  'the signature in a piece, with a length': open(0x30, signed.all, algorithm.all, long(0x23, signature.all)),
  'the signature in two pieces': open(0x30, signed.all, algorithm.all, open(0x23, long(3, signature.body.subarray(0, 9)), long(4, signature.body.subarray(9)))),
  'the signature open-ended, but in no pieces': open(0x30, signed.all, algorithm.all, open(3, signature.body)),
  'one element too many': open(0x30, body, Buffer.from([5, 0])),
  'an end in what has a length': long(0x30, join(body, end)),
  'one in another': open(0x30, open(0x30, body)),
  'all open-ended': all(der, open),
  'all with longer lengths': all(der, long),
  'very deep': join(...Array(50000).fill(Buffer.from([0x30, 0x80]))),
  'very deep, with all ends': join(...Array(50000).fill(Buffer.from([0x30, 0x80])), Buffer.alloc(100000)),
  'a signature in pieces of pieces': open(0x30, signed.all, algorithm.all, join(...Array(20000).fill(Buffer.from([0x23, 0x80])), signature.all, Buffer.alloc(40000))),
  'the signed part very deep': open(0x30, join(...Array(20000).fill(Buffer.from([0x30, 0x80])), signed.all, Buffer.alloc(40000)), algorithm.all, signature.all),
  'a length beyond the end': join(Buffer.from([0x30, 0x83, 0, 0xff, 0xff]), body),
  'the largest length': join(Buffer.from([0x30, 0x88, 0x7f, 255, 255, 255, 255, 255, 255, 255]), body),
  'a length that would be negative': join(Buffer.from([0x30, 0x88, 255, 255, 255, 255, 255, 255, 255, 255]), body),
  'a length of more bytes than there are': Buffer.from([0x30, 0xff, 1, 2, 3]),
  'an inner length beyond the end': open(0x30, join(Buffer.from([0x30, 0x83, 0, 0xff, 0xff]), signed.body), algorithm.all, signature.all),
  'an inner length into the next element': open(0x30, long(0x30, join(signed.body, algorithm.all.subarray(0, 4))), algorithm.all.subarray(4), signature.all),
  'nothing in it': open(0x30),
  'only its beginning': Buffer.from([0x30, 0x80]),
  'one byte': Buffer.from([0x30]),
};
const armour = (b) => `-----BEGIN CERTIFICATE-----\n${b.toString('base64').replace(/.{64}(?=.)/g, '$&\n')}\n-----END CERTIFICATE-----\n`;
for (const [name, given] of Object.entries(cases)) {
  console.log(name);
  console.log('  ', tell(() => {
    const cert = new X509Certificate(given);
    const copy = structuredClone(cert);
    return [cert.raw.length - der.length, hash(cert.raw), cert.fingerprint256 === new X509Certificate(der).fingerprint256, cert.subject, cert.serialNumber, cert.verify(cert.publicKey), cert.checkIssued(cert), copy.raw.equals(cert.raw), copy.verify(cert.publicKey)].join(' ');
  }));
  console.log('  ', tell(() => { const cert = new X509Certificate(armour(given)); return [hash(cert.raw), cert.verify(cert.publicKey)].join(' '); }).replace(/^ERR_OSSL_ASN1.*/, 'refused'));
}
