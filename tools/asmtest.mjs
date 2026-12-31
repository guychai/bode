#!/usr/bin/env node
// Runs what each method of the assembler (src/jit_asm.blood) writes, on this processor, and compares with what x86-64 made of the same.
//
//   node tools/asmtest.mjs             all pieces of tests/asm/main.blood, against tests/asm/x86-64.txt
//   node tools/asmtest.mjs --save      writes that file, on x86-64
//   node tools/asmtest.mjs NAME...     what these pieces are given and what comes out
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..'), args = process.argv.slice(2), arm = process.arch === 'arm64';
const work = fs.mkdtempSync(path.join(process.env.ASMTEST_DIR ?? os.tmpdir(), 'asmtest-'));
process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }));
const run = (cmd, argv, cwd) => { const r = spawnSync(cmd, argv, { cwd, encoding: 'utf8', timeout: 300_000, maxBuffer: 1 << 28 }); if (r.error) throw r.error; return r; };

fs.mkdirSync(path.join(work, 'src'));
fs.copyFileSync(path.join(ROOT, 'tests/asm/package.blood'), path.join(work, 'package.blood'));
fs.copyFileSync(path.join(ROOT, 'tests/asm/main.blood'), path.join(work, 'src/main.blood'));
for (const name of ['jit_asm', 'jit_asm_arm64']) fs.copyFileSync(path.join(ROOT, `src/${name}.blood`), path.join(work, `src/${name}.blood`));
fs.writeFileSync(path.join(work, 'src/target.blood'), `namespace bode\n\npub const ARM64: bool = ${arm}\n`);
const built = run('blood', ['build', '-o', 'asm'], work);
if (built.status !== 0) { console.error(built.stdout + built.stderr); process.exit(1); }

const names = args.filter((a) => !a.startsWith('--')), known = path.join(ROOT, 'tests/asm/x86-64.txt');
if (names.length > 0) { for (const name of names) { const r = run(path.join(work, 'asm'), [name], work); fs.writeSync(1, r.stdout + r.stderr); if (r.status !== 0) process.exitCode = 1; } process.exit(); }
const ran = run(path.join(work, 'asm'), [], work), lines = ran.stdout.trim().split('\n');
if (ran.status !== 0) { console.log(`ended with ${ran.signal ?? ran.status} after "${lines.at(-1)}"`); process.exit(1); }
if (args.includes('--save')) {
  if (arm) throw new Error('what is right is what x86-64 does');
  fs.writeFileSync(known, ran.stdout);
}
const right = new Set(fs.readFileSync(known, 'utf8').trim().split('\n')), wrong = lines.filter((line) => !right.has(line));
for (const line of wrong) console.log(`WRONG ${line}`);
console.log(`${lines.length} pieces of code, ${wrong.length} do something else than on x86-64${lines.length === right.size ? '' : `, and there should be ${right.size}`}`);
process.exitCode = wrong.length > 0 || lines.length !== right.size ? 1 : 0;
