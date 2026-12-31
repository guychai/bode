#!/usr/bin/env node
// How long deflate and inflate take themselves, without the streams around them: microseconds for each input, the best of many rounds, by several programs in turn.
//
//   node tools/bench/zlib.mjs [--rounds N] --bin ./old --bin ./bode --bin node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

/** Inputs that are the same everywhere: a short message, JSON of two sizes, a program, words by chance, and bytes that hardly repeat. */
function inputs() {
  let s = 7;
  const r = (n) => (s = (s * 48271) % 2147483647) % n, words = Array.from({ length: 400 }, () => Array.from({ length: 2 + r(9) }, () => String.fromCharCode(97 + r(26))).join('')), word = () => words[r(400)];
  const json = (n) => JSON.stringify(Array.from({ length: n }, (_, id) => ({ id, name: word(), tags: [word(), word()], n: r(100000) / 7, ok: r(2) > 0 })));
  return { message: '{"type":"message","id":1}', json: json(8), 'large json': json(700), program: fs.readFileSync(new URL('../../lib/zlib.js', import.meta.url)), words: Array.from({ length: 12000 }, word).join(' '),
    numbers: Buffer.from(Uint32Array.from({ length: 20000 }, () => r(r(4) ? 5000 : 1e9)).buffer) };
}
function measure() {
  const out = Buffer.alloc(1 << 20), found = {}, best = (n, f) => { let b = Infinity; for (let k = 0; k < 60; k++) { const t = process.hrtime.bigint(); for (let i = 0; i < n; i++) f(); b = Math.min(b, Number(process.hrtime.bigint() - t)); } return b / n / 1000; };
  for (const [name, text] of Object.entries(inputs())) {
    const b = Buffer.from(text), n = Math.max(1, Math.floor(200000 / (b.length + 1500))), packed = zlib.deflateRawSync(b), back = zlib.createInflateRaw()._handle;
    for (const level of [1, 6]) { const h = zlib.createDeflateRaw({ level })._handle; found[`${name}, level ${level}`] = best(n, () => h.writeSync(2, b, 0, b.length, out, 0, out.length)); }
    found[`${name}, inflate`] = best(n * 4, () => { back.reset(); back.writeSync(4, packed, 0, packed.length, out, 0, out.length); });
  }
  return found;
}
if (process.argv[2] === '--here') console.log(JSON.stringify(measure()));
else {
  const bins = [], args = process.argv.slice(2);
  let rounds = 3;
  for (let i = 0; i < args.length; i += 2) if (args[i] === '--bin') bins.push(args[i + 1]); else if (args[i] === '--rounds') rounds = Number(args[i + 1]); else throw new Error(`unknown option ${args[i]}`);
  const all = bins.map(() => ({}));
  for (let k = 0; k < rounds; k++) bins.forEach((bin, i) => {
    const r = spawnSync(bin, [fileURLToPath(import.meta.url), '--here'], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${bin}: ${r.stderr}`);
    for (const [name, t] of Object.entries(JSON.parse(r.stdout))) all[i][name] = Math.min(all[i][name] ?? Infinity, t);
  });
  console.log(['us'.padEnd(22), ...bins.map((b) => b.padStart(14))].join(' '));
  for (const name of Object.keys(all[0])) console.log([name.padEnd(22), ...all.map((f) => f[name].toFixed(1).padStart(14))].join(' '));
}
