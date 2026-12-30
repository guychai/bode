// Diffie-Hellman with keys that give the shared secret away: it is refused, as by OpenSSL.
const crypto = require('crypto');
const show = (r) => (Buffer.isBuffer(r) ? r.toString('hex').slice(0, 30) + ' ' + r.length : r);
const t = (n, f) => { let r; try { r = show(f()); } catch (e) { r = '! ' + e.code + ' ' + e.message; } console.log(n, r); };
const p = crypto.getDiffieHellman('modp1').getPrime();
const big = (x) => { const b = Buffer.from(p); b[b.length - 1] += x; return b; };
for (const [n, k] of [['empty', Buffer.alloc(0)], ['0', Buffer.alloc(1)], ['0x32', Buffer.alloc(32)], ['1', Buffer.from([1])], ['p-1', big(-1)], ['p', p], ['2p', Buffer.concat([Buffer.from([1]), p])]]) {
  const d = crypto.createDiffieHellman(p, 2); d.setPrivateKey(k);
  t(n + ' priv', () => d.getPrivateKey()); t(n + ' pub', () => d.getPublicKey());
  t(n + ' secret', () => d.computeSecret(Buffer.alloc(90, 5)));
  t(n + ' gen', () => d.generateKeys()); t(n + ' priv', () => d.getPrivateKey()); t(n + ' secret', () => d.computeSecret(Buffer.alloc(90, 5)));
  const e = crypto.createDiffieHellman(p, 2); e.setPrivateKey(Buffer.from([9])); e.setPublicKey(k); t(n + ' setpub', () => e.getPublicKey()); t(n + ' secret of', () => e.computeSecret(k)); t(n + ' gen', () => e.generateKeys());
  const g = crypto.createDiffieHellman(p, 2); g.setPublicKey(k); t(n + ' only pub', () => g.computeSecret(Buffer.alloc(90, 5))); t(n + ' gen', () => g.generateKeys().length > 88);
}
const h = (b) => BigInt('0x' + (b.toString('hex') || '0'));
const der = (tag, ...c) => { const b = Buffer.concat(c), n = b.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), b]); };
const int = (v) => { let s = v.toString(16); if (s.length % 2) s = '0' + s; let b = Buffer.from(s, 'hex'); if (b[0] & 128) b = Buffer.concat([Buffer.from([0]), b]); return der(2, b); };
const oid = Buffer.from('06092a864886f70d010301', 'hex');
const priv = (p, g, x) => crypto.createPrivateKey({ key: der(0x30, int(0n), der(0x30, oid, der(0x30, int(p), int(g))), der(4, int(x))), format: 'der', type: 'pkcs8' });
const pub = (p, g, y) => crypto.createPublicKey({ key: der(0x30, der(0x30, oid, der(0x30, int(p), int(g))), der(3, Buffer.from([0]), int(y))), format: 'der', type: 'spki' });
for (const name of ['modp5']) {
  const p = h(crypto.getDiffieHellman(name).getPrime()), q = p >> 1n;
  for (const [n, x] of [['3', 3n], ['0', 0n], ['1', 1n], ['q', q], ['2q', 2n * q], ['q-1', q - 1n]]) for (const [m, y] of [['2', 2n], ['5', 5n], ['p-2', p - 2n], ['p-1', p - 1n], ['p', p], ['p+2', p + 2n], ['1', 1n], ['0', 0n]]) {
    t(`${name} x=${n} y=${m}`, () => crypto.diffieHellman({ privateKey: priv(p, 2n, x), publicKey: pub(p, 2n, y) }));
  }
}
