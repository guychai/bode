#!/usr/bin/env node
// Adds the library compiled ahead (src/library_image.blood) to a binary, after `blood build`. The binary makes the image itself, from its own library and
// with its own compiler. Without one it works the same, but starts slower.
//
// tools/build.sh does this after `blood build`.
//
//   node tools/gen_image.mjs [BINARY]            ./bode
//   node tools/gen_image.mjs --check [BINARY]    whether the binary has an image, and the one that it would make now
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2), check = args[0] === '--check';
if (check) args.shift();
const bin = path.resolve(args[0] ?? 'bode');
const PT_LOAD = 1, PT_PHDR = 6, PT_IMAGE = 0x65646f62, PAGE = 4096, SIZE = 56;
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
if (exe.readUInt32BE(0) !== 0x7f454c46 || exe[4] !== 2 || exe[5] !== 1 || exe.readUInt16LE(54) !== SIZE) fail(`${bin} is not an ELF file of 64 bits`);
const word = (b, at) => Number(b.readBigUInt64LE(at));
const table = word(exe, 32), count = exe.readUInt16LE(56);
const segments = Array.from({ length: count }, (_, i) => exe.subarray(table + i * SIZE, table + (i + 1) * SIZE)), type = (s) => s.readUInt32LE(0);

const there = segments.find((s) => type(s) === PT_IMAGE);
if (there) {
  const from = word(there, 8), same = image.equals(exe.subarray(from, from + word(there, 32)));
  if (!same) fail(`${bin} has an image that is not the one it makes now: build it again`);
  console.log('the image is up to date');
  process.exit(0);
}
if (check) fail(`${bin} has no image`);

// Behind everything else, in a segment of its own, and so is the table of segments, for which there is no room where it was: as in lib/internal/sea_build.js.
const loads = segments.filter((s) => type(s) === PT_LOAD);
const base = word(loads[0], 16) - word(loads[0], 8), last = Math.max(...loads.map((s) => word(s, 16) + word(s, 40) - base));
const at = up(Math.max(exe.length, last), PAGE), head = up(SIZE * (count + 2), PAGE);
const entry = (kind, offset, length, align) => {
  const s = Buffer.alloc(SIZE);
  s.writeUInt32LE(kind, 0);
  s.writeUInt32LE(4, 4); // readable
  [offset, base + offset, base + offset, length, length, align].forEach((n, i) => s.writeBigUInt64LE(BigInt(n), 8 + i * 8));
  return s;
};
const moved = segments.map((s) => (type(s) === PT_PHDR ? entry(PT_PHDR, at, SIZE * (count + 2), 8) : s));
moved.splice(moved.findLastIndex((s) => type(s) === PT_LOAD) + 1, 0, entry(PT_LOAD, at, head, PAGE));
moved.push(entry(PT_IMAGE, at + head, image.length, PAGE));
const out = Buffer.concat([exe, Buffer.alloc(at - exe.length), ...moved, Buffer.alloc(head - SIZE * (count + 2)), image]);
out.writeBigUInt64LE(BigInt(at), 32);
out.writeUInt16LE(count + 2, 56);
fs.writeFileSync(`${bin}.new`, out, { mode: fs.statSync(bin).mode });
fs.renameSync(`${bin}.new`, bin);
