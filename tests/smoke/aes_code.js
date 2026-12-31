// AES in the modes that have machine code: all lengths around eight blocks, in pieces, counters that overflow and tags that are wrong, against what Node gave (a hash over
// all of it); and the same without machine code
'use strict';
const { strictEqual, deepStrictEqual, throws } = require('node:assert');
const crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
let seed = 5;
const bytes = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; b[i] = seed >>> 16; } return b; };
const all = crypto.createHash('sha256'), lengths = [0, 1, 15, 16, 17, 32, 48, 112, 127, 128, 129, 143, 144, 240, 256, 257, 272, 1000, 4096, 5003];
for (const bits of [128, 192, 256]) for (const mode of ['ecb', 'cbc', 'ctr', 'gcm']) for (const n of lengths) {
  const name = `aes-${bits}-${mode}`, key = bytes(bits / 8), text = bytes(n), aad = bytes(n % 300);
  const ivs = mode === 'ecb' ? [null] : mode === 'gcm' ? [bytes(12), bytes(16), bytes(100)] : [bytes(16), Buffer.alloc(16, 255), Buffer.from('00112233445566778899aabbfffffffd', 'hex')];
  for (const iv of ivs) {
    const c = crypto.createCipheriv(name, key, iv), d = crypto.createDecipheriv(name, key, iv), at = [n >> 1, Math.min(n, 16), Math.min(n, 131)][n % 3];
    if (mode === 'gcm') { c.setAAD(aad); d.setAAD(aad); }
    const out = Buffer.concat([c.update(text.subarray(0, at)), c.update(text.subarray(at)), c.final()]);
    all.update(out);
    if (mode === 'gcm') { all.update(c.getAuthTag()); d.setAuthTag(c.getAuthTag()); }
    const cut = Math.min(out.length, 33);
    deepStrictEqual(Buffer.concat([d.update(out.subarray(0, cut)), d.update(out.subarray(cut)), d.final()]), text, `${name} ${n}`);
    if (mode !== 'gcm') continue;
    // one bit less in the tag, the text or what goes with it
    for (const what of ['tag', 'text', 'aad']) {
      const parts = { tag: Buffer.from(c.getAuthTag()), text: Buffer.from(out), aad: Buffer.from(aad) }, b = parts[what];
      if (b.length === 0) continue;
      b[(n * 7) % b.length] ^= 1 << (n % 8);
      const bad = crypto.createDecipheriv(name, key, iv).setAAD(parts.aad).setAuthTag(parts.tag);
      throws(() => { bad.update(parts.text); bad.final(); }, `${name} ${n} ${what}`);
    }
  }
}
const sum = all.digest('hex');
if (process.argv[2]) console.log(sum);
else {
  strictEqual(sum, 'a324900622ce262c150654ff942d386bf33c488bec0db6359224916aca2d987d');
  strictEqual(spawnSync(process.execPath, ['--jitless', __filename, 'sum'], { encoding: 'utf8' }).stdout.trim(), sum);
  console.log('ok');
}
