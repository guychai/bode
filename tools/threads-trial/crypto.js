const c = require('crypto'), z = require('zlib'), { promisify: P } = require('util'); const s = +process.argv[2], out = (...a) => console.log(...a.map((x) => (Buffer.isBuffer(x) ? c.createHash('md5').update(x).digest('hex') : x)));
(async () => {
  const data = Buffer.from(Array.from({ length: 70000 + s * 100 }, (_, i) => (i * i * (s + 3) >> 3) & 255));
  for (const h of ['md5', 'sha1', 'sha256', 'sha512', 'sha3-256']) out(h, c.createHash(h).update(data).digest());
  const key = c.createHash('sha256').update(`k${s}`).digest(), iv = key.subarray(0, 12);
  for (const n of ['aes-256-gcm', 'chacha20-poly1305']) { const e = c.createCipheriv(n, key, iv, { authTagLength: 16 }), b = Buffer.concat([e.update(data), e.final()]); out(n, b, e.getAuthTag()); const d = c.createDecipheriv(n, key, iv, { authTagLength: 16 }); d.setAuthTag(e.getAuthTag()); out(Buffer.concat([d.update(b), d.final()]).equals(data)); }
  const jobs = [P(c.pbkdf2)(key, iv, 300, 64, 'sha512'), P(c.scrypt)(key, iv, 64, { N: 256 }), P(z.gzip)(data).then((b) => P(z.gunzip)(b)), P(z.brotliCompress)(data.subarray(0, 9000)).then((b) => P(z.brotliDecompress)(b)), P(z.deflate)(data)];
  out(...await Promise.all(jobs));
  for (const [t, o] of [['ec', { namedCurve: 'P-256' }], ['ed25519', {}], ['x25519', {}], ['rsa', { modulusLength: 512 + 256 }]]) { const k = await P(c.generateKeyPair)(t, o); if (t === 'x25519') { const k2 = c.generateKeyPairSync(t); out(c.diffieHellman({ privateKey: k.privateKey, publicKey: k2.publicKey }).equals(c.diffieHellman({ privateKey: k2.privateKey, publicKey: k.publicKey }))); } else { const h = t === 'ed25519' ? null : 'sha256', g = c.sign(h, data, k.privateKey); out(t, c.verify(h, data, k.publicKey, g), c.verify(h, data.subarray(1), k.publicKey, g)); } }
})();
