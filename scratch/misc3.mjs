// node scratch/misc3.mjs NAME=BIN...: what outdates machine code in misc.js, for its beginnings of all lengths
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { DIR, install } from '../tools/bench/list.mjs';
const bins = process.argv.slice(2).map((b) => { const [n, p] = b.split('='); return [n, path.resolve(p)]; }), P = path.join(DIR, 'programs');
install();
const src = fs.readFileSync(path.join(P, 'misc.js'), 'utf8'), k = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const L = src.replace("require('crypto').generateKeyPairSync('rsa',{modulusLength:2048})", () => JSON.stringify(k)).split('\n').filter((l) => l.trim());
const run = (b, code) => { fs.writeFileSync(path.join(P, 'zz.js'), code); return spawnSync(b, ['programs/zz.js'], { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, BODE_JIT: 'log' } }).stderr.split('\n'); };
for (const [n, b] of bins) for (let i = 1; i <= L.length; i++) { const out = run(b, L.slice(0, i).join('\n')); console.log(n, `lines 1 to ${i}`, out.filter((l) => /epoch|drops/.test(l)).join(' ')); }
for (const [n, b] of bins) { const out = run(b, L.join('\n')); const at = out.findIndex((l) => /epoch/.test(l)); console.log(`== ${n}\n` + out.slice(Math.max(0, at - 3), at + 70).map((l) => l.slice(0, 220)).join('\n')); }
for (const [n, b] of bins) for (let i = 1; i <= 3; i++) { const out = run(b, L.join('\n') + '\nsetTimeout(()=>{},' + i * 10 + ')'); console.log(n, i, out.filter((l) => /epoch|drops/.test(l)).join(' ')); }
