// The hashes that give objects back in their inner loops: node tools/tmp_objs.mjs FOLDER
import { pathToFileURL } from 'node:url';
const D = process.argv[2], load = (d, f) => import(pathToFileURL(`${D}/${d}/node_modules/@noble/hashes/${f}`).href);
const { blake2s } = await load('two', 'blake2.js'), { argon2id } = await load('one', 'argon2.js');
const big = new Uint8Array(65536).fill(7), out = [];
for (const [name, n, f] of [['blake2s-64k', 60, () => blake2s(big)], ['argon2id-1.8', 4, () => argon2id('p', 'saltsalt', { t: 1, m: 256, p: 1 })]]) {
  const t = []; for (let r = 0; r < 9; r++) { const s = process.hrtime.bigint(); for (let i = 0; i < n; i++) f(); t.push(Number(process.hrtime.bigint() - s) / 1e6 / n); }
  t.sort((a, b) => a - b); out.push(`${name} ${t[4].toFixed(3)} ms (${t[0].toFixed(3)}-${t[8].toFixed(3)})`);
}
console.log(out.join('  '));
