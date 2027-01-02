// Trial: samples alloc_loop.cjs. node alloc_loop.mjs BIN ARGUMENTS
import { spawn, execFileSync } from 'node:child_process'; import { once } from 'node:events'; import fs from 'node:fs'; import path from 'node:path'; import { layers } from './layers.mjs';
const [bin, ...args] = process.argv.slice(2), here = import.meta.dirname, at = `/tmp/al-${process.pid}`, prog = '/tmp/sample-prog';
if (!fs.existsSync(prog)) execFileSync('cc', ['-O2', '-o', prog, path.join(here, 'sample.c')]);
const log = fs.openSync(`${at}.log`, 'w'), child = spawn(prog, ['12000', at, bin, path.join(here, 'alloc_loop.cjs'), ...args], { stdio: ['ignore', 'pipe', log], env: { ...process.env, BODE_JIT: 'ops' } });
await once(child.stdout, 'data'); await new Promise((r) => setTimeout(r, 2600)); process.kill(child.pid, 'SIGUSR1');
while (!fs.existsSync(`${at}.maps`)) await new Promise((r) => setTimeout(r, 100));
await new Promise((r) => setTimeout(r, 300)); child.kill('SIGKILL');
const text = fs.readFileSync(`${at}.log`, 'latin1'), loop = /Y loop .*: ([\d.]+) ns.*/.exec(text); console.log(loop[0]);
const t = layers(at, path.resolve(bin), Number(loop[1]));
for (const k of ['others', 'instructions']) for (const [n, r] of [...t[k]].sort((a, b) => b[1].all - a[1].all).slice(0, 24)) console.log(`  ${k[0]} ${n.padEnd(40)} ${r.all.toFixed(2)}`);
