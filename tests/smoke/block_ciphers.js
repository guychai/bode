// ARIA, Camellia and SM4: the examples of their standards, and many lengths and modes against what Node gave (a hash over all of it).
'use strict';
const { strictEqual, deepStrictEqual, throws } = require('node:assert');
const crypto = require('node:crypto'), hex = (s) => Buffer.from(s, 'hex');
const block = (name, key, text) => { const c = crypto.createCipheriv(name, hex(key), null).setAutoPadding(false); return c.update(text, 'hex', 'hex') + c.final('hex'); };
const K = '0123456789abcdeffedcba9876543210', L = '00112233445566778899aabbccddeeff', ascending = [...Array(32).keys()].map((i) => i.toString(16).padStart(2, '0')).join('');
strictEqual(block('camellia-128-ecb', K, K), '67673138549669730857065648eabe43');
strictEqual(block('camellia-192-ecb', `${K}0011223344556677`, K), 'b4993401b3e996f84ee5cee7d79b09b9');
strictEqual(block('camellia-256-ecb', K + L, K), '9acc237dff16d76c20ef7c919e3a7509');
strictEqual(block('aria-128-ecb', ascending.slice(0, 32), L), 'd718fbd6ab644c739da95f3be6451778');
strictEqual(block('aria-192-ecb', ascending.slice(0, 48), L), '26449c1805dbe7aa25a468ce263a9e79');
strictEqual(block('aria-256-ecb', ascending, L), 'f92bd7c79fb72e2f2b8f80c1972d24fc');
strictEqual(block('sm4-ecb', K, K), '681edf34d206965e86b3e94f536e4246');

let seed = 1;
const bytes = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; b[i] = seed >>> 16; } return b; };
const all = crypto.createHash('sha256'), names = crypto.getCiphers().filter((n) => /^(aria|camellia|sm4)/.test(n));
strictEqual(names.length, 68);
for (const name of names) {
  const { mode, keyLength, ivLength = 0, blockSize, nid } = crypto.getCipherInfo(name), auth = mode === 'gcm' || mode === 'ccm';
  all.update(JSON.stringify([name, mode, keyLength, ivLength, blockSize, nid]));
  for (const n of [0, 1, 15, 16, 17, 31, 32, 33, 47, 64, 100, 128, 129, 255, 256, 1000]) {
    if (n < 16 && (mode === 'xts' || name.endsWith('cts'))) continue;
    const key = bytes(keyLength), iv = ivLength ? bytes(ivLength) : null, text = bytes(n), aad = bytes(n % 40), o = auth ? { authTagLength: 16 } : {};
    const c = crypto.createCipheriv(name, key, iv, o), d = crypto.createDecipheriv(name, key, iv, o);
    if (auth) c.setAAD(aad, { plaintextLength: n });
    const whole = mode === 'ccm' || mode === 'xts' || name.endsWith('cts'), at = whole ? n : n >> 1;
    const out = Buffer.concat([c.update(text.subarray(0, at)), whole ? Buffer.alloc(0) : c.update(text.subarray(at)), c.final()]);
    all.update(out);
    if (auth) { all.update(c.getAuthTag()); d.setAuthTag(c.getAuthTag()); d.setAAD(aad, { plaintextLength: n }); }
    deepStrictEqual(Buffer.concat([d.update(out), d.final()]), text, `${name} ${n}`);
    if (auth) {
      const bad = crypto.createDecipheriv(name, key, iv, o), tag = c.getAuthTag();
      tag[n % 16] ^= 1;
      bad.setAuthTag(tag).setAAD(aad, { plaintextLength: n });
      throws(() => { bad.update(out); bad.final(); });
    }
  }
}
for (const xtsStandard of ['GB', 'IEEE']) all.update(crypto.createCipheriv('sm4-xts', bytes(32), bytes(16), { xtsStandard }).update(bytes(77)));
strictEqual(all.digest('hex'), '1b5d397a655fafa0ceed58ff030e36840aad423e8e8e24dca56ff342f4c8c075');
// private keys closed with them
const { privateKey } = crypto.generateKeyPairSync('ed25519');
for (const cipher of ['aria-128-cbc', 'aria-256-ctr', 'camellia-192-ofb', 'sm4-cfb', 'sm4-ecb']) {
  const key = privateKey.export({ type: 'pkcs8', format: 'pem', cipher, passphrase: 'x' });
  strictEqual(crypto.createPrivateKey({ key, passphrase: 'x' }).equals(privateKey), true);
}
