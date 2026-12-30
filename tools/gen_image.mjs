#!/usr/bin/env node
// Adds the library compiled ahead (src/library_image.blood) to a binary, after `blood build`. The binary makes the image itself, from its own library and
// with its own compiler. Without one it works the same, but starts slower.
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
const TYPE = 0x80646f62, PAGE = 4096, SIZE = 64; // (a type of those that are free for applications)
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

const exe = fs.readFileSync(bin);
if (exe.readUInt32BE(0) !== 0x7f454c46 || exe[4] !== 2 || exe[5] !== 1 || exe.readUInt16LE(58) !== SIZE) fail(`${bin} is not an ELF file of 64 bits with sections`);
const word = (b, at) => Number(b.readBigUInt64LE(at));
const table = word(exe, 40), count = exe.readUInt16LE(60), named = exe.readUInt16LE(62);
const sections = Array.from({ length: count }, (_, i) => Buffer.from(exe.subarray(table + i * SIZE, table + (i + 1) * SIZE)));

const there = sections.find((s) => s.readUInt32LE(4) === TYPE);
if (there) {
  const from = word(there, 24), old = Buffer.from(exe.subarray(from, from + word(there, 32)));
  if (old.length > MARK + 8) old.fill(0, MARK, MARK + 8);
  const same = image.equals(old);
  if (!same) fail(`${bin} has an image that is not the one it makes now: build it again`);
  console.log('the image is up to date');
  process.exit(0);
}
if (check) fail(`${bin} has no image`);

// What tells this binary from every other, for snapshots and code in the compile cache: two builds of the same source need not agree about what is in there.
crypto.createHash('sha256').update(exe).update(image).digest().copy(image, MARK, 0, 8);

// Behind everything else, as a section of its own, which nothing loads and `strip` keeps; then the names of all sections with that of the new one, and their table.
const strings = sections[named], names = Buffer.concat([exe.subarray(word(strings, 24), word(strings, 24) + word(strings, 32)), Buffer.from('.bode_image\0')]);
const at = up(exe.length, PAGE), namesAt = at + image.length, tableAt = up(namesAt + names.length, 8);
const entry = Buffer.alloc(SIZE);
entry.writeUInt32LE(names.length - 12, 0);
entry.writeUInt32LE(TYPE, 4);
for (const [place, n] of [[24, at], [32, image.length], [48, PAGE]]) entry.writeBigUInt64LE(BigInt(n), place);
strings.writeBigUInt64LE(BigInt(namesAt), 24);
strings.writeBigUInt64LE(BigInt(names.length), 32);
const out = Buffer.concat([exe, Buffer.alloc(at - exe.length), image, names, Buffer.alloc(tableAt - namesAt - names.length), ...sections, entry]);
out.writeBigUInt64LE(BigInt(tableAt), 40);
out.writeUInt16LE(count + 1, 60);
fs.writeFileSync(`${bin}.new`, out, { mode: fs.statSync(bin).mode });
fs.renameSync(`${bin}.new`, bin);
