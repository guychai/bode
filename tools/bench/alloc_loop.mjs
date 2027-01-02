// Trial: samples alloc_loop.cjs. node alloc_loop.mjs BIN ARGUMENTS
import { spawn, execFileSync } from 'node:child_process'; import { once } from 'node:events'; import fs from 'node:fs'; import path from 'node:path'; import { layers } from './layers.mjs';
const [bin, ...args] = process.argv.slice(2), here = import.meta.dirname, at = `/tmp/al-${process.pid}`, prog = '/tmp/sample-prog';
if (!fs.existsSync(prog)) execFileSync('cc', ['-O2', '-o', prog, path.join(here, 'sample.c')]);
const log = fs.openSync(`${at}.log`, 'w'), child = spawn(prog, ['16000', at, bin, path.join(here, 'alloc_loop.cjs'), ...args], { stdio: ['ignore', 'pipe', log], env: { ...process.env, BODE_JIT: process.env.SPREAD ? 'ops,spread' : 'ops' } });
await once(child.stdout, 'data'); await new Promise((r) => setTimeout(r, 1800)); process.kill(child.pid, 'SIGUSR1');
while (!fs.existsSync(`${at}.maps`)) await new Promise((r) => setTimeout(r, 100));
await new Promise((r) => setTimeout(r, 300)); child.kill('SIGKILL');
const text = fs.readFileSync(`${at}.log`, 'latin1'), loop = /Y loop .*: ([\d.]+) ns.*/.exec(text); console.log(loop[0]);
const t = layers(at, path.resolve(bin), Number(loop[1]));
const of = (re) => [...t.others].filter(([n]) => re.test(n)).reduce((x, [, r]) => x + r.all, 0).toFixed(1);
console.log(`   alloc ${of(/shared alloc/)}  group ${of(/shared (next )?group/)}  mark ${of(/shared mark/)}  native ${of(/^native/)}   `, [...t.others].filter(([n]) => /alloc|group/.test(n)).sort((a, b) => b[1].all - a[1].all).slice(0, 9).map(([n, r]) => `${n.replace('shared ', '')} ${r.all.toFixed(1)}`).join(', '));
