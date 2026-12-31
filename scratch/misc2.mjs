// node scratch/misc2.mjs ROUNDS NAME=BIN...: misc.js with a fixed key: time with the JIT and without, and what BODE_GC=log and BODE_JIT=time tell
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { DIR, install } from '../tools/bench/list.mjs';
const rounds = +process.argv[2], bins = process.argv.slice(3).map((b) => { const [n, p] = b.split('='); return [n, path.resolve(p)]; }), P = path.join(DIR, 'programs');
install();
const src = fs.readFileSync(path.join(P, 'misc.js'), 'utf8'), k = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
fs.writeFileSync(path.join(P, 'zz.js'), src.replace("require('crypto').generateKeyPairSync('rsa',{modulusLength:2048})", () => JSON.stringify(k)));
fs.writeFileSync('/tmp/use.js', "process.on('exit', () => { const u = process.cpuUsage(); require('fs').writeFileSync(process.env.USE, String((u.user + u.system) / 1000)); });");
const med = (v) => { v = [...v].sort((a, b) => a - b); return (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2; };
const run = (b, env, args = []) => { const p = spawnSync(b, [...args, '-r', '/tmp/use.js', 'programs/zz.js'], { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, USE: '/tmp/use.txt', ...env } }); return [+fs.readFileSync('/tmp/use.txt', 'utf8'), p.stdout + p.stderr]; };
for (const [n, env] of Object.entries({ usual: {}, 'no JIT': { BODE_JIT: 'off' }, 'log': { BODE_GC: 'log' } })) {
  const t = bins.map(() => []); for (let r = 0; r < rounds; r++) for (let j = 0; j < bins.length; j++) { const b = (j + r) % bins.length; t[b].push(run(bins[b][1], env)[0]); }
  console.log(n.padEnd(10) + t.map((v, i) => `${bins[i][0]} ${med(v).toFixed(1)} (${((med(v) / med(t[0]) - 1) * 100).toFixed(1)}%)`.padStart(24)).join(''));
}
for (const [n, b] of bins.slice(0, 2)) for (let i = 0; i < 2; i++) { const lines = run(b, { BODE_GC: 'log' })[1].split('\n').filter((l) => /^(gc|collect|mark|sweep|rest|stop|part)|\bms\b|µs/.test(l)); console.log(`== ${n} BODE_GC=log\n` + lines.slice(0, 60).map((l) => l.slice(0, 300)).join('\n')); }
for (const [n, b] of bins.slice(0, 2)) { const l = run(b, { BODE_JIT: 'time' })[1].split('\n').filter((x) => x.startsWith('made ')).map((x) => x.split(' ')); const by = {}; for (const x of l) { const g = x.slice(8).join(' ') || `kind ${x[5]}`; (by[x[5]] ??= [0, 0, 0]); by[x[5]][0]++; by[x[5]][1] += +x[2]; by[x[5]][2] += +x[4]; } console.log(`== ${n} JIT: ${l.length} pieces`, JSON.stringify(by)); fs.mkdirSync('out', { recursive: true }); fs.writeFileSync(`out/jit-${n}.txt`, l.map((x) => x.join(' ')).join('\n')); }
