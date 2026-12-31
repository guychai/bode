#!/usr/bin/env node
// Adds the library compiled ahead (src/library_image.blood) to a binary, after `blood build`. The binary makes the image itself, from its own library and
// with its own compiler. Without one it works the same, but starts slower. The dictionaries of Intl.Segmenter (src/words.bin) and the tables of Intl.Collator
// (src/collation.bin) come in the same way: they are data that few programs need, and as part of the source they would take a gigabyte of memory to compile.
//
// tools/build.sh does this after `blood build`.
//
//   node tools/gen_image.mjs [BINARY]            ./bode
//   node tools/gen_image.mjs --check [BINARY]    whether the binary has an image, and the one that it would make now
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2), check = args[0] === '--check';
if (check) args.shift();
const bin = path.resolve(args[0] ?? 'bode');
const MARK = 64; // where the image has the number of the whole binary (IM_MARK)
const TYPE = 0x80646f62, DATA = [['.bode_words', 0x80646f63, 'words.bin'], ['.bode_collation', 0x80646f64, 'collation.bin']], SIZE = 64; // (types of those that are free for applications)
const up = (n, to) => Math.ceil(n / to) * to;
const fail = (text) => { console.error(`gen_image: ${text}`); process.exit(1); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-image-'));
let image;
try {
  const file = path.join(dir, 'image'), r = spawnSync(bin, { env: { PATH: process.env.PATH, BODE_IMAGE: `write:${file}` }, encoding: 'utf8' });
  if (r.status !== 0) fail(`${bin} makes no image: ${r.error?.message ?? r.stderr}`);
  process.stdout.write(r.stderr);
  image = fs.readFileSync(file);
} finally { fs.rmSync(dir, { recursive: true }); }

const exe = fs.readFileSync(bin), data = DATA.map(([name, type, file]) => [name, type, fs.readFileSync(path.join(import.meta.dirname, '../src', file))]);
if (exe.readUInt32BE(0) !== 0x7f454c46 || exe[4] !== 2 || exe[5] !== 1 || exe.readUInt16LE(58) !== SIZE) fail(`${bin} is not an ELF file of 64 bits with sections`);
const word = (b, at) => Number(b.readBigUInt64LE(at));
const PAGE = exe.readUInt16LE(18) === 183 ? 65536 : 4096; // the largest that a system for this processor (183: arm64) may have
const table = word(exe, 40), count = exe.readUInt16LE(60), named = exe.readUInt16LE(62);
const sections = Array.from({ length: count }, (_, i) => Buffer.from(exe.subarray(table + i * SIZE, table + (i + 1) * SIZE)));

const there = sections.find((s) => s.readUInt32LE(4) === TYPE);
if (there) {
  const from = word(there, 24), old = Buffer.from(exe.subarray(from, from + word(there, 32)));
  if (old.length > MARK + 8) old.fill(0, MARK, MARK + 8);
  const same = image.equals(old) && data.every(([, type, bytes]) => { const s = sections.find((s) => s.readUInt32LE(4) === type); return s !== undefined && bytes.equals(exe.subarray(word(s, 24), word(s, 24) + word(s, 32))); });
  if (!same) fail(`${bin} has an image or data that are not those of now: build it again`);
  console.log('the image is up to date');
  process.exit(0);
}
if (check) fail(`${bin} has no image`);

// What tells this binary from every other, for snapshots and code in the compile cache: two builds of the same source need not agree about what is in there.
crypto.createHash('sha256').update(exe).update(image).update(Buffer.concat(data.map((d) => d[2]))).digest().copy(image, MARK, 0, 8);

// Behind everything else, as sections of their own, which nothing loads and `strip` keeps; then the names of all sections with the new ones, and their table.
const strings = sections[named], names = [exe.subarray(word(strings, 24), word(strings, 24) + word(strings, 32))], pieces = [exe];
let end = exe.length, nameAt = names[0].length;
/** Puts `data` at a multiple of `to`, and says where that is. */
const append = (data, to) => { const at = up(end, to); pieces.push(Buffer.alloc(at - end), data); end = at + data.length; return at; };
for (const [name, type, bytes] of [['.bode_image', TYPE, image], ...data]) {
  const entry = Buffer.alloc(SIZE);
  entry.writeUInt32LE(nameAt, 0);
  entry.writeUInt32LE(type, 4);
  for (const [place, n] of [[24, append(bytes, PAGE)], [32, bytes.length], [48, PAGE]]) entry.writeBigUInt64LE(BigInt(n), place);
  sections.push(entry);
  names.push(Buffer.from(`${name}\0`));
  nameAt += name.length + 1;
}
strings.writeBigUInt64LE(BigInt(append(Buffer.concat(names), 1)), 24);
strings.writeBigUInt64LE(BigInt(nameAt), 32);
const tableAt = append(Buffer.concat(sections), 8), out = Buffer.concat(pieces);
out.writeBigUInt64LE(BigInt(tableAt), 40);
out.writeUInt16LE(sections.length, 60);
fs.writeFileSync(`${bin}.new`, out, { mode: fs.statSync(bin).mode });
fs.renameSync(`${bin}.new`, bin);
