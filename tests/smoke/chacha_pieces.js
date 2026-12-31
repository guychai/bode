// ChaCha20 and ChaCha20-Poly1305 with all lengths around eight blocks, in pieces, in place where the stream begins anywhere, and with a counter that goes on into the nonce
const crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
let all = '';
const say = (...a) => { all += a.join(' ') + '\n'; };
const bytes = (n, seed) => crypto.createHash('shake256', { outputLength: n }).update(String(seed)).digest();
const sum = (h) => h.digest('hex').slice(0, 32);
const key = bytes(32, 'key'), text = bytes(9000, 'text');
const once = (iv, data) => { const c = crypto.createCipheriv('chacha20', key, iv); return Buffer.concat([c.update(data), c.final()]); };
for (const [name, start] of [['zero', 0], ['before the counter ends', 0xfffffff5], ['at its end', 0xffffffff], ['eight before', 0xfffffff8], ['nine before', 0xfffffff7]]) {
  const iv = bytes(16, 'iv'), h = crypto.createHash('sha256');
  iv.writeUInt32LE(start, 0);
  for (const n of [0, 1, 63, 64, 65, 128, 191, 192, 193, 255, 256, 257, 320, 448, 511, 512, 513, 575, 576, 640, 704, 1023, 1024, 1025, 1100, 4095, 4096, 4097, 5000, 8192, 9000]) h.update(once(iv, text.subarray(0, n)));
  say(name, sum(h));
  // in pieces it is the same
  const whole = once(iv, text);
  for (const steps of [[1, 700, 13], [63, 512, 65], [300, 257, 3, 600], [64, 1024], [5000, 1]]) {
    const c = crypto.createCipheriv('chacha20', key, iv), out = [];
    for (let at = 0, i = 0; at < text.length; i++) { const n = steps[i % steps.length]; out.push(c.update(text.subarray(at, at + n))); at += n; }
    out.push(c.final());
    if (!Buffer.concat(out).equals(whole)) say('not the same in pieces of', steps);
  }
}
{
  // the vectors of RFC 8439, 2.4.2 and 2.8.2, the first also at the start of a text that is long enough for eight blocks at once
  const words = Buffer.from("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
  const k = Buffer.from(Array.from({ length: 32 }, (_, i) => i)), iv = Buffer.from('01000000000000000000004a00000000', 'hex');
  const want = '6e2e359a2568f98041ba0728dd0d6981e97e7aec1d4360c20a27afccfd9fae0bf91b65c5524733ab8f593dabcd62b3571639d624e65152ab8f530c359f0861d807ca0dbf500d6a6156a38e088a22b65e52bc514d16ccf806818ce91ab77937365af90bbf74a35be6b40b8eedf2785e42874d';
  for (const more of [0, 1000, 5000]) {
    const out = crypto.createCipheriv('chacha20', k, iv).update(Buffer.concat([words, Buffer.alloc(more)]));
    say('RFC 8439, 2.4.2', more, out.toString('hex', 0, words.length) === want);
  }
  const c = crypto.createCipheriv('chacha20-poly1305', Buffer.from(Array.from({ length: 32 }, (_, i) => 128 + i)), Buffer.from('070000004041424344454647', 'hex'), { authTagLength: 16 });
  c.setAAD(Buffer.from('50515253c0c1c2c3c4c5c6c7', 'hex'), { plaintextLength: words.length });
  const e = Buffer.concat([c.update(words), c.final()]);
  say('RFC 8439, 2.8.2', e.toString('hex').startsWith('d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d6'), c.getAuthTag().toString('hex') === '1ae10b594f09e26a7e902ecbd0600691');
}
{
  const h = crypto.createHash('sha256');
  for (let n = 0; n < 1300; n += 37) {
    const c = crypto.createCipheriv('chacha20-poly1305', key, bytes(12, n), { authTagLength: 16 });
    c.setAAD(text.subarray(0, n % 50), { plaintextLength: n });
    const e = Buffer.concat([c.update(text.subarray(0, n)), c.final()]), tag = c.getAuthTag();
    h.update(e); h.update(tag);
    const d = crypto.createDecipheriv('chacha20-poly1305', key, bytes(12, n), { authTagLength: 16 });
    d.setAAD(text.subarray(0, n % 50), { plaintextLength: n });
    d.setAuthTag(tag);
    if (!Buffer.concat([d.update(e), d.final()]).equals(text.subarray(0, n))) say('not the same back', n);
  }
  say('with a tag', sum(h));
}
// base64 and SHA-3 of all lengths, which have ways of their own for whole pieces
{
  const h = crypto.createHash('sha256');
  for (let n = 0; n < 200; n++) for (const e of ['base64', 'base64url']) h.update(text.subarray(n, n * 2).toString(e) + '\n');
  h.update(Buffer.from(Array.from({ length: 256 * 48 }, (_, i) => (i * 7 + (i >> 8)) & 255)).toString('base64'));
  say('base64', sum(h));
  for (const name of ['sha3-224', 'sha3-256', 'sha3-384', 'sha3-512', 'shake128', 'shake256']) {
    const s = crypto.createHash('sha256');
    for (let n = 0; n < 300; n += 7) s.update(crypto.createHash(name, name.startsWith('shake') ? { outputLength: 40 } : {}).update(text.subarray(n, n * 2)).digest());
    say(name, sum(s));
  }
}
process.stdout.write(all);
// and without machine code
if (process.argv[2] !== 'plain') { const r = spawnSync(process.execPath, ['--jitless', __filename, 'plain'], { encoding: 'utf8' }); console.log(r.stdout === all ? 'the same without machine code' : r.stdout + r.stderr); }
