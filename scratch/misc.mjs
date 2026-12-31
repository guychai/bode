// node scratch/misc.mjs ROUNDS NAME=BIN...: tests/packages/programs/misc.js as a whole, with a fixed RSA key, and each of its lines alone: median ms of processor time, and by how much it differs from the first
import { spawnSync, execSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto';
import { DIR, install } from '../tools/bench/list.mjs';
const rounds = +process.argv[2], bins = process.argv.slice(3).map((b) => { const [n, p] = b.split('='); return [n, path.resolve(p)]; }), P = path.join(DIR, 'programs');
install();
const src = fs.readFileSync(path.join(P, 'misc.js'), 'utf8'), k = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const fixed = src.replace("require('crypto').generateKeyPairSync('rsa',{modulusLength:2048})", () => JSON.stringify(k));
if (fixed === src) throw new Error('no key there');
fs.writeFileSync('/tmp/use.js', "process.on('exit', () => { const u = process.cpuUsage(); require('fs').writeFileSync(process.env.USE, String((u.user + u.system) / 1000)); });");
const things = { whole: src, 'fixed key': fixed, empty: '' }; fixed.split('\n').forEach((l, i) => { if (l.trim()) things[`${i + 1} ${l.slice(0, 40)}`] = l; });
Object.keys(things).forEach((n, i) => fs.writeFileSync(path.join(P, `zz${i}.js`), things[n]));
const med = (v) => { v = [...v].sort((a, b) => a - b); return (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2; };
console.log(os.cpus()[0].model, rounds, 'rounds', bins.map(([n]) => n).join(' '));
Object.keys(things).forEach((n, i) => {
  const t = bins.map(() => []);
  for (let r = 0; r < rounds; r++) for (let j = 0; j < bins.length; j++) { const b = (j + r) % bins.length; const p = spawnSync(bins[b][1], ['-r', '/tmp/use.js', `programs/zz${i}.js`], { cwd: DIR, env: { ...process.env, USE: '/tmp/use.txt' } }); if (p.status !== 0 && r === 0) console.log(n, bins[b][0], p.status, p.signal, String(p.stderr).slice(0, 200)); t[b].push(+fs.readFileSync('/tmp/use.txt', 'utf8')); }
  console.log(n.padEnd(44) + t.map((v) => `${med(v).toFixed(1)} ${((med(v) / med(t[0]) - 1) * 100).toFixed(1)}% min ${Math.min(...v).toFixed(1)}`.padStart(28)).join(''));
});
const at = Object.keys(things).indexOf('fixed key');
if (process.env.COUNT) for (const [n, b] of bins.slice(0, 2)) {
  const e = { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, USE: '/tmp/use.txt' } };
  const s = spawnSync('perf', ['stat', '-e', 'instructions:u', b, `programs/zz${at}.js`], e); console.log(n, 'perf:', String(s.stderr).split('\n').filter((l) => /instr|not/.test(l)).join(' ').slice(0, 200) || s.error?.code);
  const c = spawnSync('valgrind', ['--tool=callgrind', '--smc-check=all', `--callgrind-out-file=/tmp/cg.${n}`, b, `programs/zz${at}.js`], e); console.log(n, 'valgrind:', c.status, c.signal, String(c.stderr).split('\n').slice(-12).join('\n').slice(0, 1500));
  const a = spawnSync('callgrind_annotate', ['--threshold=99', `/tmp/cg.${n}`], e); console.log(n, String(a.stdout).split('\n').slice(0, 75).join('\n').slice(0, 9000));
}
