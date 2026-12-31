#!/usr/bin/env node
// Writes src/collation.bin: ICU's tables for sorting texts by the rules of languages (Intl.Collator, localeCompare). They are taken from the data in the Node
// that runs this, so that both have the same ones; tools/gen_image.mjs puts the file into the binary, and src/collation.blood reads it.
//
//   node tools/gen_collation.mjs
//
// The file, of numbers of 32 bits: how many names there are; for each, in order, 24 bytes with a language as ICU writes it, or with one and a way to sort
// ("zh_Hant", "de/phonebook"), and the place of its table; then the tables. A table begins with HEAD numbers, places counted from its begin:
//   0 options, as i18n/collationsettings.h has them    1 the highest primary weight that ignorePunctuation ignores
//   2, 3 place and length of the trie's index    4, 5 of its data    6 the first character that has the last value of the data
//   7, 8 of the 64-bit weights    9, 10 of the 32-bit ones    11, 12 of the tries of contractions and prefixes
//   13 the table that moves scripts (256 bytes), or 0    14, 15 of the ranges for bytes that are split there, 16 from where on nothing moves
//   17 the first byte of numbers, for numeric, and 0x100 if ICU has no short way for Latin letters there (i18n/collationfastlatin.h), as in all tables for searching    18, 19 place and length of a list of
//   16-bit units, each two of which are the first and the one after the last of a row: characters that something before them may be read together with, besides those of the first table
// What a table does not have, or does not know (FALLBACK_CE32), the first one has: that of the root.
import fs from 'node:fs';
import path from 'node:path';
import { bundle, icuData } from './icu_data.mjs';

const HEAD = 20, { exe, table } = icuData(), fail = (text) => { console.error(`gen_collation: ${text}`); process.exit(1); };
const files = new Map();
for (const [name, at] of table) if (/^coll\/(?!res_index).*\.res$/.test(name)) files.set(name.slice(5, -4), bundle(exe, at));

const scripts = {};
/** The characters of a set as ICU writes it (common/uset.cpp, uset_serialize), as rows of units: [first, after the last]. What needs two units counts for the first. */
function rows(set) {
  const unit = (i) => set.readUInt16LE(i * 2), more = unit(0) >= 0x8000, length = unit(0) & 0x7fff, bmp = more ? unit(1) : length, from = more ? 2 : 1, ends = [], out = [];
  for (let i = 0; i < bmp; i++) ends.push(unit(from + i));
  for (let i = bmp; i < length; i += 2) ends.push(unit(from + i) * 0x10000 + unit(from + i + 1));
  if (ends.length % 2) ends.push(0x110000);
  for (let i = 0; i < ends.length; i += 2) {
    const [low, high] = [ends[i], ends[i + 1]], lead = (c) => 0xd7c0 + (c >> 10);
    if (low < 0x10000) out.push([low, Math.min(high, 0x10000)]);
    if (high > 0x10000) out.push([lead(Math.max(low, 0x10000)), lead(high - 1) + 1]);
  }
  return out;
}
/** The same for marks, which move over each other when a text is taken apart, and for the second units of characters. */
function marks() {
  const out = [[0xdc00, 0xe000]];
  for (let c = 0x300; c < 0x110000; c++) {
    if (c === 0xd800) c = 0xe000;
    const s = String.fromCodePoint(c);
    if (c !== 0x345 && `\u0345${s}`.normalize('NFD') === `\u0345${s.normalize('NFD')}`) continue;
    const unit = s.charCodeAt(0);
    out.push([unit, unit + 1]);
  }
  return out;
}
/** Rows in order, joined where they touch. */
const joined = (list) => list.sort((a, b) => a[0] - b[0]).reduce((out, [low, high]) => { const last = out.at(-1); if (last && low <= last[1]) last[1] = Math.max(last[1], high); else out.push([low, high]); return out; }, []);
/** One of ICU's tables (i18n/collationdatareader.h) as described above. */
function convert(b) {
  if (b.toString('latin1', 12, 16) !== 'UCol' || b[16] !== 5) fail('the tables have another format');
  b = b.subarray(b.readUInt16LE(0));
  const count = b.readInt32LE(0), at = (i) => (i < count ? b.readInt32LE(i * 4) : -1), part = (i) => (i + 1 < count ? b.subarray(at(i), at(i + 1)) : Buffer.alloc(0));
  const options = at(1) & 0xffff, head = new Uint32Array(HEAD), pieces = [];
  let end = HEAD * 4;
  const put = (piece, to, size) => { if (piece.length === 0) return; const pad = -end & 7; pieces.push(Buffer.alloc(pad), piece); end += pad; head[to] = end; if (size) head[to + 1] = piece.length / size; end += piece.length; };
  const trie = part(7);
  if (trie.length > 0) {
    if (trie.toString('latin1', 0, 4) !== '2irT' || (trie.readUInt16LE(4) & 15) !== 1) fail('a trie has another format');
    const index = trie.readUInt16LE(6) * 2, data = trie.readUInt16LE(8) * 16;
    put(trie.subarray(16, 16 + index), 2, 2);
    put(trie.subarray(16 + index, 16 + index + data), 4, 4);
    head[6] = trie.readUInt16LE(14) << 11;
  }
  put(part(9), 7, 8);
  put(part(11), 9, 4);
  put(part(13), 11, 2);
  // codes of scripts, and behind them the ranges, whose higher half is not 0
  const codes = Array.from({ length: part(5).length / 4 }, (_, i) => part(5).readUInt32LE(i * 4)), ranges = codes.filter((c) => c >>> 16 !== 0);
  if (part(6).length > 0) put(part(6), 13);
  const split = ranges.findIndex((r) => (r & 0xff0000) !== 0);
  if (split >= 0) { put(Buffer.from(Uint32Array.from(ranges.slice(split)).buffer), 14, 4); head[16] = ranges.at(-1) & 0xffff0000; }
  const s = part(16);
  if (s.length > 0) { const n = s.readUInt16LE(0); for (let g = 0; g < 4; g++) scripts[g] = s.readUInt16LE(2 * (1 + n + 16 + s.readUInt16LE(2 * (1 + n + g)) + 1)); }
  if (options & 0xc && options & 0x80) fail('an unknown group of characters');
  const beside = joined([...(tables.length === 0 ? marks() : []), ...(part(14).length > 0 ? rows(part(14)) : [])]);
  put(Buffer.from(Uint16Array.from(beside.flat().map((c) => Math.min(c, 0xffff))).buffer), 18, 2);
  head[0] = options;
  head[1] = scripts[(options >> 4) & 7] * 0x10000 - 1;
  head[17] = at(1) >>> 24 | ((at(1) >>> 16 & 0xff) === 0 ? 0x100 : 0);
  return Buffer.concat([Buffer.from(head.buffer), ...pieces, Buffer.alloc(-end & 7)]);
}

const tables = [];
tables.push(convert(exe.subarray(table.get('coll/ucadata.icu'))));
const places = new Map([['', 0]]), names = new Map();
function placeOf(binary) {
  const key = binary.toString('latin1');
  if (!places.has(key)) { places.set(key, tables.length); tables.push(convert(binary)); }
  return places.get(key);
}
/** A language and those whose rules it has where it has none. */
function* chain(name) {
  for (let f = files.get(name); f; f = files.get(name)) {
    if (f['%%ALIAS']) { name = f['%%ALIAS']; continue; }
    yield f.collations ?? {};
    if (name === 'root') return;
    name = f['%%Parent'] ?? (name.includes('_') ? name.replace(/_[^_]*$/, '') : 'root');
  }
  fail(`no ${name}`);
}
for (const name of files.keys()) {
  const all = [...chain(name)], usual = all.find((c) => c.default)?.default ?? 'standard', kinds = new Set(all.flatMap((c) => Object.keys(c)));
  if (name.includes('__') || name.endsWith('_')) continue; // (old ways to name a way to sort)
  for (const kind of ['standard', ...kinds]) {
    const found = all.map((c) => c[kind]?.['%%CollationBin']).find((b) => b);
    if (found === undefined && kind !== 'standard') continue;
    const place = found ? placeOf(found) : 0;
    names.set(`${name}/${kind}`, place);
    if (kind === usual) names.set(name, place);
  }
  if (!names.has(name)) fail(`${name} has no ${usual}`);
}

const sorted = [...names.keys()].sort((a, b) => (a < b ? -1 : 1)), begin = [], index = Buffer.alloc(8 + sorted.length * 28 + (sorted.length % 2) * 4);
let size = index.length;
for (const t of tables) { begin.push(size); size += t.length; }
index.writeUInt32LE(sorted.length, 0);
sorted.forEach((name, i) => { if (name.length > 23) fail(name); index.write(name, 8 + i * 28, 'latin1'); index.writeUInt32LE(begin[names.get(name)], 8 + i * 28 + 24); });
fs.writeFileSync(path.resolve(import.meta.dirname, '../src/collation.bin'), Buffer.concat([index, ...tables]));
// the languages that sort ASCII in another way than the root, whose order of it src/collation.blood knows by itself: lib/internal/intl/collator.js names them
const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)), texts = [...ascii, ...ascii.flatMap((a) => ascii.map((b) => a + b))].sort(new Intl.Collator('en').compare);
const differs = (l) => { const { compare } = new Intl.Collator(l, { ignorePunctuation: false, caseFirst: 'false' }); return texts.some((t, i) => i > 0 && compare(texts[i - 1], t) >= 0); };
const tags = [...new Set([...names.keys()].map((name) => name.split('/')[0].replaceAll('_', '-')))].filter((l) => l !== 'root' && !/POSIX/i.test(l)), own = tags.filter((l) => !l.includes('-') && differs(l));
console.log(`languages with an order of their own for ASCII: ${own.sort().join(' ')}`);
// (scripts and regions can have one where the language has none, as Serbian in Latin letters, and the other way round)
console.log(`others than their language there: ${tags.filter((l) => l.includes('-') && differs(l) !== own.includes(l.split('-')[0])).join(' ')}`);
console.log(`the tables of ICU ${process.versions.icu}: ${tables.length} for ${sorted.length} names, ${size} bytes`);
