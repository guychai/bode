// node scratch/misc4.mjs BIN: why machine code is outdated in misc.js, with what was asked through functions
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { DIR, install } from '../tools/bench/list.mjs';
const b = path.resolve(process.argv[2]), P = path.join(DIR, 'programs'); install();
const src = fs.readFileSync(path.join(P, 'misc.js'), 'utf8'), k = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
fs.writeFileSync(path.join(P, 'zz.js'), src.replace("require('crypto').generateKeyPairSync('rsa',{modulusLength:2048})", () => JSON.stringify(k)));
const out = spawnSync(b, ['programs/zz.js'], { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, BODE_JIT: 'log' } }).stderr.split('\n').filter((l) => /^why: | changed, with /.test(l)).map((l) => l.slice(0, 200));
const n = new Map(); for (const l of out) n.set(l, (n.get(l) ?? 0) + 1);
console.log([...n].filter(([l]) => !/asked/.test(l) || / 48 /.test(l)).map(([l, c]) => `${c} ${l}`).join('\n'));
