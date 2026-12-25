#!/usr/bin/env node
// Generates src/unicode_tables.blood: compact range tables for RegExp Unicode property escapes,
// case-canonicalization maps, and ID_Start/ID_Continue.
//
// Usage: node tools/gen_unicode_tables.mjs [path/to/test262]
//
// Property *names* (and their aliases) and the strings of the v-mode properties of strings are
// harvested from test262's generated property-escape tests; the code point *sets* are computed
// with Node's own RegExp engine, so the tables follow Node's Unicode version.
//
// Encoding: every number is a varint of base-32 digits, most significant first; all digits but
// the last carry +32. Digit v is written as the char (v < 52 ? 40 + v : 41 + v), which avoids
// `"`, `$`, `\` and `{` in Blood string literals.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t262 = process.argv[2] || process.env.BODE_TEST262 || path.join(root, 'third_party/test262');
const genDir = path.join(t262, 'test/built-ins/RegExp/property-escapes/generated');
if (!fs.existsSync(genDir)) { console.error(`missing ${genDir}`); process.exit(1); }

function digitChar(v) { return String.fromCharCode(v < 52 ? 40 + v : 41 + v); }
function enc(n) {
  if (n < 0 || !Number.isInteger(n)) throw new Error('bad ' + n);
  const ds = [];
  do { ds.unshift(n & 31); n = Math.floor(n / 32); } while (n > 0);
  return ds.map((d, i) => digitChar(i < ds.length - 1 ? d + 32 : d)).join('');
}
const zig = (n) => (n >= 0 ? n * 2 : -n * 2 - 1);

// All code points except surrogates, in one string; index <-> code point mapping.
let all = '';
for (let c = 0; c < 0xD800; c++) all += String.fromCharCode(c);
for (let c = 0xE000; c < 0x10000; c++) all += String.fromCharCode(c);
for (let c = 0x10000; c <= 0x10FFFF; c++) all += String.fromCodePoint(c);
function idxToCp(i) {
  if (i < 0xD800) return i;
  if (i < 0xF800) return i + 0x800;
  return 0x10000 + (i - 0xF800) / 2;
}

// idxToCp on the index of the last code unit of a surrogate pair gives a fractional value;
// fix rangesOf by computing hi from the end index instead.
function fixHi(i) { return Number.isInteger(idxToCp(i)) ? idxToCp(i) : idxToCp(i - 1); }
function rangesOfFixed(re) {
  const ranges = [];
  const g = new RegExp(re + '+', 'gu');
  for (const m of all.matchAll(g)) ranges.push([idxToCp(m.index), fixHi(m.index + m[0].length - 1)]);
  const one = new RegExp('^' + re + '$', 'u');
  for (let c = 0xD800; c <= 0xDFFF; c++) if (one.test(String.fromCharCode(c))) ranges.push([c, c]);
  ranges.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of ranges) {
    if (out.length && out[out.length - 1][1] + 1 >= r[0]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

function encRanges(rs) {
  let prev = 0, s = '';
  for (const [lo, hi] of rs) { s += enc(lo - prev) + enc(hi - lo); prev = hi + 1; }
  return s;
}

const norm = { General_Category: 'gc', gc: 'gc', Script: 'sc', sc: 'sc', Script_Extensions: 'scx', scx: 'scx' };

// ---- code point properties
const files = fs.readdirSync(genDir).filter((f) => f.endsWith('.js')).sort();
const data = [];      // encoded range strings
const names = [];     // [key, dataIndex]
const dataIdx = new Map();
const rawSets = new Map(); // key -> ranges (for ID_Start etc.)
for (const f of files) {
  const src = fs.readFileSync(path.join(genDir, f), 'utf8');
  const escs = [...new Set([...src.matchAll(/\\p\{([^}]+)\}/g)].map((m) => m[1]))];
  if (!escs.length) continue;
  const isGc = f.startsWith('General_Category_-_');
  const keys = new Set();
  for (const e of escs) {
    const eq = e.indexOf('=');
    if (eq >= 0) keys.add(norm[e.slice(0, eq)] + '=' + e.slice(eq + 1));
    else keys.add(isGc ? 'gc=' + e : e);
  }
  const rs = rangesOfFixed('\\p{' + escs[0] + '}');
  const enc_ = encRanges(rs);
  let di = dataIdx.get(enc_);
  if (di === undefined) { di = data.length; data.push(enc_); dataIdx.set(enc_, di); }
  for (const k of keys) names.push([k, di]);
  for (const k of keys) rawSets.set(k, rs);
}

// ---- properties of strings (v flag)
const strDir = path.join(genDir, 'strings');
const strNames = [];
const strData = [];
for (const f of fs.readdirSync(strDir).filter((f) => /^[A-Za-z_]+\.js$/.test(f)).sort()) {
  const name = f.slice(0, -3);
  const src = fs.readFileSync(path.join(strDir, f), 'utf8');
  const m = src.match(/matchStrings:\s*\[([\s\S]*?)\]/);
  // the array literal is plain JS string literals: evaluate it
  const strs = new Function('return [' + m[1] + ']')();
  // multi-code-point strings only; single code points go into the range set
  const singles = [];
  let s = '';
  let count = 0;
  for (const str of strs) {
    const cps = [...str].map((c) => c.codePointAt(0));
    if (cps.length === 1) { singles.push(cps[0]); continue; }
    s += enc(cps.length);
    for (const c of cps) s += enc(c);
    count++;
  }
  singles.sort((a, b) => a - b);
  const rs = [];
  for (const c of singles) {
    if (rs.length && rs[rs.length - 1][1] + 1 === c) rs[rs.length - 1][1] = c;
    else rs.push([c, c]);
  }
  strNames.push(name);
  strData.push([encRanges(rs), s]);
}

// ---- case canonicalization
// Non-unicode (Canonicalize with toUppercase), BMP code units only.
const upperPairs = [];
for (let c = 0; c < 0x10000; c++) {
  if (c >= 0xD800 && c <= 0xDFFF) continue;
  const u = String.fromCharCode(c).toUpperCase();
  if (u.length !== 1) continue;
  const uc = u.charCodeAt(0);
  if (uc === c) continue;
  if (c >= 128 && uc < 128) continue;
  upperPairs.push([c, uc]);
}
// Unicode: classes of simple case folding, found with Node's /ui matching.
const cased = rangesOfFixed('[\\p{CWCM}\\p{CWCF}\\p{CWL}\\p{CWU}\\p{CWT}]');
const casedCps = [];
for (const [lo, hi] of cased) for (let c = lo; c <= hi; c++) casedCps.push(c);
const casedStr = casedCps.map((c) => String.fromCodePoint(c)).join(' ');
const rep = new Map();
for (const c of casedCps) {
  if (rep.has(c)) continue;
  const esc = '\\u{' + c.toString(16) + '}';
  const cls = [];
  for (const m of casedStr.matchAll(new RegExp(esc, 'giu'))) cls.push(m[0].codePointAt(0));
  if (!cls.includes(c)) cls.push(c);
  // representative: the simple case folding when it is in the class (lowercase), else min
  const lowers = cls.filter((x) => String.fromCodePoint(x).toLowerCase() === String.fromCodePoint(x));
  const r = lowers.length ? Math.min(...lowers) : Math.min(...cls);
  for (const x of cls) rep.set(x, r);
}
const foldPairs = [...rep].filter(([c, r]) => c !== r).sort((a, b) => a[0] - b[0]);

function encPairs(ps) {
  let prev = 0, s = '';
  for (const [c, t] of ps) { s += enc(c - prev) + enc(zig(t - c)); prev = c; }
  return s;
}

// ---- emit
const lines = [];
lines.push('/// Generated by tools/gen_unicode_tables.mjs from Node ' + process.version + ' (Unicode ' + process.versions.unicode + ').');
lines.push('/// Do not edit by hand. See the generator for the encoding.');
lines.push('namespace bode');
lines.push('');
lines.push('/// "|key:index|..." for code point properties. Keys: gc=V, sc=V, scx=V, or a binary property name.');
lines.push('pub const UPROP_NAMES: str = "|' + names.map(([k, i]) => k + ':' + i).join('|') + '|"');
lines.push('');
lines.push('/// Range data of property `i` (pairs of gap-from-previous-end and length-1).');
lines.push('pub fn uprop_data(i: u64) -> str {');
lines.push('    match i {');
data.forEach((d, i) => lines.push(`        ${i} => "${d}",`));
lines.push('        _ => "",');
lines.push('    }');
lines.push('}');
lines.push('');
lines.push('/// "|name:index|..." for properties of strings (v flag).');
lines.push('pub const USTRPROP_NAMES: str = "|' + strNames.map((n, i) => n + ':' + i).join('|') + '|"');
lines.push('');
lines.push('/// Single code points of string property `i`, as ranges.');
lines.push('pub fn ustrprop_ranges(i: u64) -> str {');
lines.push('    match i {');
strData.forEach((d, i) => lines.push(`        ${i} => "${d[0]}",`));
lines.push('        _ => "",');
lines.push('    }');
lines.push('}');
lines.push('');
lines.push('/// Multi-code-point strings of string property `i`: (length, code points...)*.');
lines.push('pub fn ustrprop_strings(i: u64) -> str {');
lines.push('    match i {');
strData.forEach((d, i) => lines.push(`        ${i} => "${d[1]}",`));
lines.push('        _ => "",');
lines.push('    }');
lines.push('}');
lines.push('');
lines.push('/// Non-unicode Canonicalize: (code unit delta, zigzag(target - unit)) pairs.');
lines.push('pub const UCASE_UPPER: str = "' + encPairs(upperPairs) + '"');
lines.push('');
lines.push('/// Unicode Canonicalize (simple case folding classes): code point -> class representative.');
lines.push('pub const UCASE_FOLD: str = "' + encPairs(foldPairs) + '"');
lines.push('');
const outPath = path.join(root, 'src/unicode_tables.blood');
fs.writeFileSync(outPath, lines.join('\n'));
console.log(`wrote ${outPath}: ${names.length} names, ${data.length} sets, ${strNames.length} string props, ${upperPairs.length} upper, ${foldPairs.length} fold`);
