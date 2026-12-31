#!/usr/bin/env node
// Whether the instructions in src/napi_arm64.blood are what the comments beside them say: `s.words([0x…]) // add x0, x0, #8; ret`. It needs a clang that knows arm64.
//
//   node tools/check_arm64.mjs            compares
//   node tools/check_arm64.mjs --write    writes the numbers from the comments
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const file = path.resolve(import.meta.dirname, '../src/napi_arm64.blood');
const lines = fs.readFileSync(file, 'utf8').split('\n'), LINE = /^(\s*s\.words\(\[)([^\]]*)(\]\)\s*\/\/ )(.*)$/;
const all = lines.map((l, i) => ({ i, m: LINE.exec(l) })).filter((x) => x.m);
const said = all.flatMap(({ m }) => m[4].split(';').map((s) => s.trim()));
const r = spawnSync('clang', ['--target=aarch64-linux-gnu', '-march=armv8-a', '-c', '-x', 'assembler', '-', '-o', '-'], { input: `${said.join('\n')}\n`, maxBuffer: 1 << 24 });
if (r.status !== 0) { console.error(String(r.stderr ?? r.error)); process.exit(1); }
// the section .text of the ELF file
const b = r.stdout, at = Number(b.readBigUInt64LE(40)), names = Number(b.readBigUInt64LE(at + b.readUInt16LE(62) * 64 + 24));
let code;
for (let s = 0; s < b.readUInt16LE(60); s++) {
  const h = at + s * 64, name = names + b.readUInt32LE(h), from = Number(b.readBigUInt64LE(h + 24));
  if (b.toString('latin1', name, b.indexOf(0, name)) === '.text') code = b.subarray(from, from + Number(b.readBigUInt64LE(h + 32)));
}
if (code.length !== said.length * 4) { console.error(`${said.length} instructions, but ${code.length} bytes`); process.exit(1); }
let k = 0, wrong = 0;
for (const { i, m } of all) {
  const want = m[4].split(';').map(() => `0x${code.readUInt32LE(4 * k++).toString(16).toUpperCase().padStart(8, '0')}`).join(', ');
  if (want === m[2]) continue;
  wrong++;
  if (process.argv.includes('--write')) lines[i] = `${m[1]}${want}${m[3]}${m[4]}`;
  else console.log(`${file}:${i + 1}: ${m[4]}\n  is ${want}\n  not ${m[2]}`);
}
if (process.argv.includes('--write')) fs.writeFileSync(file, lines.join('\n'));
console.log(`${said.length} instructions in ${all.length} lines, ${wrong} lines ${process.argv.includes('--write') ? 'written' : 'wrong'}`);
process.exitCode = wrong && !process.argv.includes('--write') ? 1 : 0;
