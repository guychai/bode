// Keys and files of strangers say how much work there is: beyond the limits of OpenSSL they are refused, at once.
const c = require('crypto'), { RSA_NO_PADDING: padding, RSA_PKCS1_PSS_PADDING: pss } = c.constants;
const started = Date.now();
const show = (name, f) => { let r; try { r = String(f()); } catch (e) { r = `${e.code} ${e.message}`; } console.log(name, r); };
const rsa = (bits, e) => {
  const n = Buffer.alloc(Math.ceil(bits / 8), 0xff);
  n[0] = 0xff >> ((8 - bits % 8) % 8); n[5] = 0x31;
  return c.createPublicKey({ key: { kty: 'RSA', n: n.toString('base64url'), e: e.toString('base64url') }, format: 'jwk' });
};
const small = Buffer.from([1, 0, 1]), e64 = Buffer.alloc(8, 0xff), e65 = Buffer.concat([Buffer.from([1]), e64]), long = Buffer.alloc(300, 0x7f);
for (const [bits, e] of [[3072, e65], [3072, long], [3073, e64], [3073, e65], [16384, long], [16384, small], [16385, small], [60000, long], [2048, long]]) {
  const key = rsa(bits, e), x = Buffer.alloc(Math.ceil(bits / 8), 1), name = `${bits} ${e.length}`;
  show(name, () => c.publicEncrypt({ key, padding }, x).toString('hex').slice(0, 24));
  show(name, () => c.publicDecrypt({ key, padding }, x).toString('hex').slice(0, 24));
  show(name, () => c.verify('sha256', x, key, x));
  show(name, () => c.verify('sha256', x, { key, padding: pss }, x));
}
show('a key of 2^31 bits', () => c.generateKeyPairSync('rsa', { modulusLength: 2 ** 31 }));
show('and of one less', () => c.generateKeyPairSync('rsa', { modulusLength: 2 ** 31 - 1 }));
show('q of 168 bits', () => c.generateKeyPairSync('dsa', { modulusLength: 1024, divisorLength: 168 }));
for (const bits of [10000, 10008, 32768]) {
  const p = Buffer.alloc(bits / 8, 255), dh = c.createDiffieHellman(p, 2);
  dh.setPrivateKey(Buffer.from([5]));
  show(`dh ${bits}`, () => dh.verifyError);
  show(`dh ${bits}`, () => dh.computeSecret(Buffer.from([7])).toString('hex').slice(-8));
  show(`dh ${bits}`, () => c.generateKeyPairSync('dh', { prime: p, generator: 2 }).publicKey.type);
}
// what a file with a password asks for
const der = (tag, ...parts) => { const b = Buffer.concat(parts); return Buffer.concat([Buffer.from(b.length < 128 ? [tag, b.length] : [tag, 129, b.length]), b]); };
const oid = (hex) => der(6, Buffer.from(hex, 'hex')), int = (hex) => der(2, Buffer.from(hex, 'hex')), salt = der(4, Buffer.alloc(8, 1));
const file = (kdf) => der(0x30, der(0x30, oid('2a864886f70d01050d'), der(0x30, kdf, der(0x30, oid('60864801650304012a'), der(4, Buffer.alloc(16))))), der(4, Buffer.alloc(48)));
const open = (kdf) => c.createPrivateKey({ key: file(kdf), format: 'der', type: 'pkcs8', passphrase: 'x' });
for (const n of ['00', '01', '0800', '00ffffffff', '010000000000', '7fffffffffff']) {
  show(`rounds ${n}`, () => open(der(0x30, oid('2a864886f70d01050c'), der(0x30, salt, int(n), der(0x30, oid('2a864886f70d0209'), Buffer.from([5, 0]))))));
}
for (const [N, r, p] of [['0400', '08', '01'], ['010000', '08', '01'], ['40000000', '08', '01'], ['02', '40000000', '01'], ['02', '01', '7fffffff'], ['0100000000000000', '01', '01'], ['03', '08', '01']]) {
  show(`scrypt ${N} ${r} ${p}`, () => open(der(0x30, oid('2b06010401da47040b'), der(0x30, salt, int(N), int(r), int(p)))));
}
console.log(Date.now() - started < 20000 ? 'in time' : `slow: ${Date.now() - started} ms`);
