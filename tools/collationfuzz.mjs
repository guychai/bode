#!/usr/bin/env node
// Intl.Collator and localeCompare: bode and Node have to sort alike.
//
//   node tools/collationfuzz.mjs [locales...] [--count N] [--seed N] [--bin PATH] [--node PATH] [--jobs N] [--show N]
//
// locales  which to try, with their ways to sort, such as `sv` or `de-u-co-phonebk` (default: all that have rules of their own, and the root as `root`)
// --count  how many pairs of texts for each (default 20000)
// --show   how many differences of a locale are shown (default 5)
//
// - The place of each character among all others: of all there are for the root, else of the scripts that languages have rules for.
// - Random texts of a few characters of a few scripts, with marks, whole and taken apart, most of them made from each other; with all options in turn.
// - That the order is one: compare(b, a) is the opposite of compare(a, b), and of three texts none is before itself.
//
// One difference is Node's and stays: see SLIP. Such pairs are counted, and the last line says how many there were.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BLOCK = 500, CHUNK = 256;
const LANGUAGES = ('root af am ar as az be bg blo bn bo br bs bs-Cyrl ca ceb chr cs cy da de de-AT dsb ee el en en-US-u-va-posix eo es et fa fa-AF ff-Adlm fi fil fo fr fr-CA fy gl gu ha haw he hi hr hsb hu hy ig is ' +
  'ja ka kk kk-Arab kl km kn ko kok ku ky lkt ln lo lt lv mk ml mn mr mt my nb nn no nso om or pa pl ps ro ru se si sk sl smn sq sr sr-Latn sv ta te th tk tn to tr ug uk ur uz vi wo yi yo zh zh-Hant zh-HK zh-TW yue pt it nl pa-Arab').split(' ');

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));
/** Characters that rules are about, or that are read together with others. */
const SETS = [
  range(0x61, 0x7a), range(0x41, 0x5a), [...'chCHlLjJnNgGdDzZsSyYtTaAeEouwqx'], [...'aAbBcCdD'], range(0xc0, 0x17f), range(0x180, 0x24f), range(0x1e00, 0x1eff), [...'·lLˈʼ\'’iIıİŋðþæøåäöüßœ'],
  range(0x30, 0x39), [...'0123456789٠١٢३४５６０'], [...' _-,;:!?.\'"()[]{}@*/\\&#%`^+<=>|~$€¢©®°§¶'], ['\0', '\u0001', '\t', '\n', '\u00ad', '\u200b', '\u200d', '\u200c', '\ufeff', '\u2060', '\ufffe', '\uffff', '\ufdd0', '\ud800', '\udc00', '\ue000', '\u{f0000}', '\u0378', '\u{1f600}', '\u{1f1e9}', '\ufffd'],
  range(0x370, 0x3ff), range(0x1f00, 0x1fff), range(0x400, 0x4ff), range(0x531, 0x587), range(0x5d0, 0x5f4), range(0x621, 0x6d3), range(0x64b, 0x65f), range(0x905, 0x94d), range(0x985, 0x9cd), range(0xb85, 0xbcd), range(0xc85, 0xccd), range(0xd05, 0xd4d), range(0xd85, 0xdca), range(0xe01, 0xe4e), range(0xe81, 0xecd),
  range(0xf40, 0xfbc), range(0x1000, 0x1059), range(0x10d0, 0x10fa), range(0x1100, 0x11ff), range(0xac00, 0xac60), range(0x1780, 0x17d3), range(0x3041, 0x30ff), [...'かがカガキーゝゞヽヾはばぱハバパｶｷﾞﾟｰァあぁ'], range(0x4e00, 0x4e60), [...'一二三上下中国日本語漢字阿八嚓重長行'], range(0x3105, 0x312f), range(0x3400, 0x3410), range(0x20000, 0x20010), range(0xf900, 0xf910), range(0x1e900, 0x1e943), range(0x1e950, 0x1e959),
];
// (Not those above U+FFFF: where several of them follow a letter that begins a contraction, ICU gives an order of its own to them.)
const MARKS = [range(0x300, 0x362), ['\u0301', '\u0300', '\u0308', '\u030a', '\u0327', '\u0323', '\u031b', '\u0302', '\u0306', '\u030c', '\u0328', '\u0338'], ['\u0f71', '\u0f72', '\u0f74', '\u0f80', '\u0f39'], ['\u3099', '\u309a'], ['\u0345', '\u0342', '\u0313', '\u0314'], ['\u20dd', '\u20d0', '\u0483', '\u05b0', '\u0651', '\u093c', '\u09bc', '\u0e48']];

/**
 * Where ICU contradicts itself, in Japanese: two texts begin alike up to a voicing mark, and an iteration mark or ー follows in one of them. It then looks back for the character before,
 * over the mark, and goes on from a wrong place: "\u309aヾb" is before "\u309aヾa" when the latter is taken apart, and not when both are.
 * Left out is only a pair with these characters where bode's answers are an order and Node's are none, or where bode says what Node itself says of both texts taken apart,
 * or without the mark that it stumbles over.
 */
const SLIP = /[\u3099\u309a](?=[\u309d\u309e\u30fc-\u30fe])/;

function dice(seed) {
  let s = seed | 0;
  const below = (n) => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  return { below, of: (list) => list[below(list.length)] };
}
/** The options of a block, and its texts. */
function* pairs(seed, at, locale) {
  const { below, of } = dice(Math.imul(seed, 0x9E3779B1) ^ Math.imul(at + 1, 0x85EBCA6B)), o = {};
  if (below(3)) {
    if (below(2)) o.sensitivity = of(['base', 'accent', 'case', 'variant']);
    if (below(3) === 0) o.numeric = below(4) > 0;
    if (below(3) === 0) o.caseFirst = of(['upper', 'lower', 'false']);
    if (below(3) === 0) o.ignorePunctuation = below(4) > 0;
    if (below(5) === 0) o.usage = 'search';
  }
  yield o;
  for (let i = 0; i < BLOCK; i++) {
    const letters = Array.from({ length: 2 + below(5) }, () => of(of(SETS))), marks = Array.from({ length: 1 + below(3) }, () => of(of(MARKS))), often = below(4) ? 6 : 2;
    if (below(3) === 0) letters.push(of(SETS[2]), of(SETS[2]), of(SETS[2]));
    const part = () => (below(often) ? of(letters) : of(marks)), text = () => Array.from({ length: below(9) === 0 ? 20 + below(60) : below(9) }, part);
    const form = (t) => { const s = t.join(''); return below(3) ? s : s.normalize(of(['NFC', 'NFD'])); };
    const a = text(), next = () => {
      if (below(4) === 0) return text();
      const b = [...a];
      for (let k = 1 + below(2); k > 0; k--) switch (below(5)) { case 0: b.splice(below(b.length + 1), 0, part()); break; case 1: b.splice(below(b.length + 1), 1); break; case 2: b.push(...text()); break; case 3: { const j = below(b.length + 1); if (b[j]) b[j] = below(2) ? b[j].toUpperCase() : b[j].toLowerCase(); break; } default: if (b.length > 0) b[below(b.length)] = part(); }
      return b;
    };
    yield [form(a), form(next()), form(next())];
  }
}

const show = (s) => JSON.stringify(s) + (/^[ -~]*$/.test(s) ? '' : ` (${[...s].slice(0, 90).map((c) => c.codePointAt(0).toString(16)).join(' ')})`);
/** Prints a sum for each block, or what one block is made of. */
function child(locale, seed, count, one) {
  if (locale === 'root') locale = 'en';
  const mixed = (h, n) => Math.imul(h ^ (n + 2), 0x01000193) >>> 0, all = locale === 'en', chars = [];
  for (let c = 0; c < (all ? 0x110000 : 0x3400); c++) if (c < 0xe0100 || c > 0xefe00) chars.push(String.fromCodePoint(c));
  if (!all) chars.push(...range(0xa640, 0xa7ff), ...range(0xac00, 0xac20), ...range(0xf900, 0xfaff), ...range(0xfb00, 0xffff), ...range(0x1e900, 0x1e95f), ...(/^(?:zh|ja|ko|yue)/.test(locale) ? [...range(0x3400, 0x9fff), ...range(0x20000, 0x2a700)] : range(0x4e00, 0x4e20)));
  const c = new Intl.Collator(locale, { ignorePunctuation: false }), order = chars.map((_, i) => i).sort((x, y) => c.compare(chars[x], chars[y])), places = new Uint32Array(chars.length);
  let place = 0;
  order.forEach((x, i) => { if (i > 0 && c.compare(chars[order[i - 1]], chars[x]) !== 0) place++; places[x] = place; });
  if (one === undefined) for (let i = 0; i < chars.length; i += CHUNK) { let h = 0; for (let k = i; k < Math.min(i + CHUNK, chars.length); k++) h = mixed(h, places[k]); console.log(`place ${i} ${h}`); }
  if (one?.startsWith('place')) {
    // what is right before it
    const at = +one.split(' ')[1], first = new Map();
    for (const x of order) if (!first.has(places[x])) first.set(places[x], chars[x]);
    for (let k = at; k < Math.min(at + CHUNK, chars.length); k++) console.log(`${show(chars[k])}\t${places[k]}, after ${show(first.get(places[k] - 1) ?? '')}`);
  }
  for (let at = 0; at * BLOCK < count; at++) {
    if (one !== undefined && one !== `pairs ${at}`) continue;
    const [o, ...texts] = pairs(seed, at, locale), { compare } = new Intl.Collator(locale, o), sign = (n) => (n < 0 ? -1 : n > 0 ? 1 : 0);
    let h = 0;
    for (const [x, y, z] of texts) {
      const [r, s, t, back] = [compare(x, y), compare(y, z), compare(x, z), compare(y, x)].map(sign), wrong = r + back !== 0 || (r === s && t !== r) || (r === 0 && s !== t);
      const again = at % 4 === 0 ? sign(x.localeCompare(y, locale, o)) : r;
      h = [r, s, t, wrong ? 1 : 0, again].reduce(mixed, h);
      if (one === undefined) continue;
      const apart = (p, q) => (SLIP.test(x + '|' + y + '|' + z) ? '\t' + [(t) => t.normalize('NFD'), (t) => t.replace(SLIP, '')].map((f) => sign(compare(f(p), f(q)))) : '');
      for (const [p, q, n] of [[x, y, r], [y, z, s], [x, z, t]]) console.log(`${JSON.stringify(o)} ${show(p)} | ${show(q)}\t${n}${wrong ? ' and no order' : ''}${apart(p, q)}`);
      if (at % 4 === 0) console.log(`localeCompare with ${JSON.stringify(o)} ${show(x)} | ${show(y)}\t${again}${apart(x, y)}`);
    }
    if (one === undefined) console.log(`pairs ${at} ${h}`);
  }
}

const args = process.argv.slice(2);
if (args[0] === '--child') { child(args[1], +args[2], +args[3], args[4]); await new Promise((written) => process.stdout.write('', written)); process.exit(0); }

const o = { count: 20000, seed: 1, bin: './bode', node: process.execPath, jobs: 2, show: 5 }, wanted = [];
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('--')) { wanted.push(args[i]); continue; }
  const name = args[i].slice(2);
  if (!Object.hasOwn(o, name)) throw new Error(`unknown option ${args[i]}`);
  o[name] = typeof o[name] === 'number' ? +args[++i] : args[++i];
}
const run = (bin, locale, one) => new Promise((resolve) => {
  const p = spawn(path.resolve(bin), [fileURLToPath(import.meta.url), '--child', locale, o.seed, o.count, ...(one === undefined ? [] : [one])], { stdio: ['ignore', 'pipe', 'pipe'] }), out = [], err = [];
  p.stdout.on('data', (d) => out.push(d)); p.stderr.on('data', (d) => err.push(d));
  p.on('close', (code, signal) => resolve(code === 0 ? Buffer.concat(out).toString().trimEnd().split('\n') : [`failed (${signal ?? code}) ${Buffer.concat(err).toString().trim().split('\n').slice(0, 5).join(' ')}`]));
});
const waiting = wanted.length ? wanted : LANGUAGES.flatMap((l) => [l, ...(l === 'root' ? ['en-u-co-emoji', 'en-u-co-eor'] : new Intl.Locale(l).getCollations().filter((c) => c !== 'emoji' && c !== 'eor').map((c) => `${l}-u-co-${c}`))]);
let bad = 0, tried = 0, slips = 0;
await Promise.all(Array.from({ length: o.jobs }, async () => {
  for (let locale; (locale = waiting.shift()) !== undefined;) {
    const [ours, theirs] = [await run(o.bin, locale), await run(o.node, locale)];
    tried++;
    if (theirs[0].startsWith('failed')) throw new Error(`Node ${theirs[0]}`);
    if (ours.length !== theirs.length && !ours[0].startsWith('failed')) ours.unshift(`failed: ${ours.length} lines of ${theirs.length}`);
    const where = theirs.map((t, i) => (t === ours[i] ? '' : t.split(' ').slice(0, 2).join(' '))).filter((t) => t !== '');
    if (where.length === 0) continue;
    let real = ours[0].startsWith('failed') || where.length > 12;
    const lines = [`${locale}: ${ours[0].startsWith('failed') ? ours[0] : `${where.filter((w) => w.startsWith('place')).length} blocks of characters and ${where.filter((w) => w.startsWith('pairs')).length} of texts differ`}`];
    // (a character that is somewhere else moves all behind it, so the first ones say most)
    for (const kind of ['place', 'pairs']) {
      let shown = 0, same = [];
      for (const one of where.filter((w) => w.startsWith(kind)).slice(0, 12)) {
        if (shown >= o.show) break;
        const [x, y] = [await run(o.bin, locale, one), await run(o.node, locale, one)];
        if (x.join('\n') === y.join('\n')) { same.push(one); real = true; continue; }
        for (let i = 0; i < y.length && shown < o.show; i++) {
          if (x[i] === y[i]) continue;
          const [[what, a], [, b, apart]] = [(x[i] ?? '\t').split('\t'), y[i].split('\t')];
          if (kind === 'pairs' && apart !== undefined && (apart.split(',').includes(a) || (b.endsWith('no order') && !a.endsWith('no order')))) { slips++; continue; }
          real = true;
          if (kind === 'place' && a.split(', after ')[1] === b.split(', after ')[1]) continue;
          shown++;
          lines.push(`  ${what}: ${a}, in Node ${b} (${one})`);
        }
      }
      // (then what was compared before them counts, which must never be)
      if (same.length > 0) lines.push(`  the same as in Node when they are asked for alone: ${same.join(', ')}`);
    }
    if (!real) continue;
    bad++;
    console.log(lines.join('\n'));
  }
}));
console.log(`${tried} ways to sort, ${bad} with differences (seed ${o.seed}, ${o.count} pairs each)${slips ? `; ${slips} times Node contradicts itself (SLIP)` : ''}`);
process.exit(bad ? 1 : 0);
