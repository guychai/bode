#!/usr/bin/env node
// Writes src/words.bin: the dictionaries of ICU by which Intl.Segmenter finds words in texts that have no spaces between them. They are taken from the
// data in the Node that runs this, so that both have the same ones; tools/gen_image.mjs puts the file into the binary, and src/words.blood reads it.
//
//   node tools/gen_words.mjs
//
// The file: for each of KINDS four numbers of 32 bits, where its trie begins, how many bytes it has, 1 for one of 16-bit units and what its first character is
// (what has bytes counts from there), and then the tries as ICU has them (common/ucharstrie.cpp, common/bytestrie.cpp).
import fs from 'node:fs';
import path from 'node:path';

const KINDS = ['cjdict', 'thaidict', 'laodict', 'khmerdict', 'burmesedict'];
const exe = fs.readFileSync(process.execPath), fail = (text) => { console.error(`gen_words: ${text}`); process.exit(1); };
const major = process.versions.icu.split('.')[0], prefix = `icudt${major}l/`;

/** The table of ICU's data: names and places, from the head of the whole. */
let table;
for (let at = 0; !table && (at = exe.indexOf('CmnD', at + 1)) > 0;) {
  const from = at - 12, head = exe.readUInt16LE(from);
  if (exe.readUInt16BE(from + 2) !== 0xda27 || exe[from + 8] !== 0) continue;
  const toc = from + head, n = exe.readUInt32LE(toc), text = (to) => exe.toString('latin1', to, exe.indexOf(0, to));
  if (n === 0 || n > 20000 || !text(toc + exe.readUInt32LE(toc + 4)).startsWith(prefix)) continue;
  table = new Map(Array.from({ length: n }, (_, i) => [text(toc + exe.readUInt32LE(toc + 4 + i * 8)).slice(prefix.length), toc + exe.readUInt32LE(toc + 8 + i * 8)]));
}
if (!table) fail(`no data of ICU ${major} in ${process.execPath}`);

const parts = [], index = Buffer.alloc(KINDS.length * 16);
let size = index.length;
KINDS.forEach((name, i) => {
  const from = table.get(`brkitr/${name}.dict`) ?? fail(`no ${name}`);
  if (exe.toString('latin1', from + 12, from + 16) !== 'Dict' || exe[from + 16] !== 1) fail(`${name} has another format`);
  // indexes of 32 bits: where the trie begins and ends, its type, and how characters become bytes
  const at = from + exe.readUInt16LE(from), [begin, end, , , type, transform] = Array.from({ length: 6 }, (_, k) => exe.readUInt32LE(at + k * 4));
  const units = (type & 7) === 1;
  if (!units && transform >>> 24 !== 1) fail(`${name} has characters of another kind`);
  [size, end - begin, Number(units), units ? 0 : transform & 0x1fffff].forEach((n, k) => index.writeUInt32LE(n, i * 16 + k * 4));
  const trie = exe.subarray(at + begin, at + end), padded = Buffer.alloc(Math.ceil(trie.length / 8) * 8);
  trie.copy(padded);
  parts.push(padded);
  size += padded.length;
  console.log(`${name}: ${trie.length} bytes`);
});
const out = path.resolve(import.meta.dirname, '../src/words.bin');
fs.writeFileSync(out, Buffer.concat([index, ...parts]));
console.log(`the dictionaries of ICU ${process.versions.icu}: ${size} bytes`);
