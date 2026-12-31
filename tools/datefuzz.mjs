#!/usr/bin/env node
// Intl.DateTimeFormat: bode and Node have to write times, ranges of times and objects of Temporal alike.
//
//   node tools/datefuzz.mjs [locales...] [--count N] [--seed N] [--bin PATH] [--node PATH] [--jobs N] [--show N]
//
// locales  which to try (default: all that there are)
// --count  how many random formats (default 20000); besides them each locale has a few usual formats, in one of the calendars in turn
// --show   how many differences are shown (default 20)
//
// Not tried, as bode goes by the standard there (docs/ARCHITECTURE.md): Chinese and Korean dates but for the years 2031 to 2050, as Node's Intl has other days
// than its Temporal in some years, objects of Temporal before 1582, and what `standard()` takes out.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const CALENDARS = [undefined, 'buddhist', 'chinese', 'coptic', 'dangi', 'ethioaa', 'ethiopic', 'gregory', 'hebrew', 'indian', 'islamic-civil', 'islamic-tbla', 'islamic-umalqura', 'iso8601', 'japanese', 'persian', 'roc'];
const USUAL = [{}, { dateStyle: 'full', timeStyle: 'full' }, { dateStyle: 'long' }, { dateStyle: 'medium', timeStyle: 'short' }, { dateStyle: 'short' }, { year: 'numeric', month: '2-digit', day: '2-digit' }, { month: 'short', day: 'numeric', hour: 'numeric' },
  { era: 'short' }, { weekday: 'short', hour: '2-digit', minute: '2-digit', dayPeriod: 'short' }, { year: '2-digit', month: 'long' }, { month: 'numeric', day: 'numeric' }, { minute: 'numeric', fractionalSecondDigits: 2 }, { year: 'numeric', month: 'narrow', day: 'numeric', weekday: 'narrow' }];
const ZONES = ['UTC', 'America/New_York', 'Asia/Kolkata', 'Europe/Berlin', '+05:30'], CYCLES = ['h11', 'h12', 'h23', 'h24'], names = ['long', 'short', 'narrow'], digits = ['numeric', '2-digit'];

function dice(seed) {
  let s = seed | 0;
  const below = (n) => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  return { below, of: (list) => list[below(list.length)] };
}
/** Random options. Each field is there once in `often`, on average. */
function options({ below, of }) {
  const o = {}, maybe = (name, values, often) => { if (below(often) === 0) o[name] = of(values); };
  if (below(4) === 0) for (const name of ['dateStyle', 'timeStyle']) maybe(name, ['full', 'long', 'medium', 'short'], 2);
  else {
    maybe('weekday', names, 4); maybe('era', names, 8); maybe('year', digits, 2); maybe('month', [...digits, ...names], 2); maybe('day', digits, 2); maybe('dayPeriod', names, 8);
    maybe('hour', digits, 3); maybe('minute', digits, 3); maybe('second', digits, 4); maybe('fractionalSecondDigits', [1, 2, 3], 9); maybe('timeZoneName', ['short', 'long', 'shortOffset', 'longOffset'], 9);
  }
  maybe('hour12', [true, false], 6); maybe('hourCycle', CYCLES, 6); maybe('calendar', CALENDARS.slice(1), 2); maybe('numberingSystem', ['latn', 'deva', 'hanidec', 'thai'], 20);
  o.timeZone = of(ZONES);
  return o;
}
const isStyled = (o) => o.dateStyle !== undefined || o.timeStyle !== undefined;
/** Leaves out of random options what test262 wants otherwise than V8 does it: the places with "STANDARD" in lib/internal/intl/datetime.js. */
function standard(o, locale, ofTemporal) {
  // hours of a tag against those of the options, with a time style
  if (o.timeStyle !== undefined && locale.includes('-hc-')) { delete o.hour12; delete o.hourCycle; }
  if (!ofTemporal || isStyled(o)) return;
  // (year and hour, as ICU's patterns lose other fields now and then)
  if (o.year === undefined) delete o.era;
  if (o.hour === undefined) { delete o.hour12; delete o.hourCycle; }
}
/** Which objects of Temporal (date, date with time, time, month of a year, day of a month, instant) lack something that a style has; only there V8 and the standard agree. */
const lacking = ({ dateStyle, timeStyle }) => { const zoned = timeStyle === 'full' || timeStyle === 'long'; return [timeStyle, zoned, dateStyle || zoned, true, true, false]; };
const isLunar = (calendar) => calendar === 'chinese' || calendar === 'dangi';
/** Prints a line for each format, from the one numbered `from`. */
function child(locales, seed, count, from) {
  const print = (n, what, result) => console.log(`${n} ${what} => ${JSON.stringify(result)}`.replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
  for (let n = from; n < locales.length * USUAL.length; n++) {
    const locale = locales[Math.floor(n / USUAL.length)], calendar = CALENDARS[(n + seed) % CALENDARS.length], o = { ...USUAL[n % USUAL.length], calendar, timeZone: 'UTC' }, f = new Intl.DateTimeFormat(locale, o);
    print(n, `${locale} ${JSON.stringify(o)}`, [f.format(1709219045000), f.format(1.001e12), f.formatRange(1.7e12, 1.7051e12), f.resolvedOptions()]);
  }
  for (let n = Math.max(from - locales.length * USUAL.length, 0); n < count; n++) {
    const d = dice(Math.imul(seed, 0x9E3779B1) ^ Math.imul(n + 1, 0x85EBCA6B)), { below, of } = d, locale = of(locales) + (below(12) ? '' : `-u-hc-${of(CYCLES)}`), o = options(d), way = below(3), kind = below(8);
    standard(o, locale, kind === 7);
    // (most times lie between 1910 and 2080, others within some 2,000 years)
    const within = (from, to) => Math.floor(from + (to - from) * (below(1e9) / 1e9)), time = isLunar(o.calendar) ? within(1.94e12, 2.5e12) : way ? within(-1.89e12, 3.5e12) : within(-7e13, 7e13), start = kind === 7 ? Math.max(time, -1.22e13) : time, end = start + of([0, 1e3, 1e5, 4e7, 1e8, 3e9, 4e10]);
    let result;
    try {
      const f = new Intl.DateTimeFormat(locale, o);
      if (kind === 3) result = f.formatToParts(start);
      else if (kind === 4) result = f.formatRange(start, end);
      else if (kind === 5) result = f.formatRangeToParts(start, end).map((p) => [p.type, p.value, p.source]);
      else if (kind === 6) result = f.resolvedOptions();
      else if (kind === 7) {
        const instant = Temporal.Instant.fromEpochMilliseconds(start), there = instant.toZonedDateTimeISO('UTC').withCalendar(f.resolvedOptions().calendar);
        const plain = there.toPlainDateTime(), isThere = plain.toZonedDateTime(o.timeZone ?? 'UTC').toPlainDateTime().equals(plain); // (a time that the zone skips is another one in V8)
        result = [there.toPlainDate(), plain, there.toPlainTime(), there.toPlainDate().toPlainYearMonth(), there.toPlainDate().toPlainMonthDay(), instant].filter((_, i) => (isThere || i !== 1) && (!isStyled(o) || lacking(o)[i])).map((v) => { try { return f.format(v); } catch (e) { return `${e.name}: ${e.message}`; } });
      } else result = f.format(start);
    } catch (e) { result = `${e.name}: ${e.message}`; }
    print(locales.length * USUAL.length + n, `${locale} ${JSON.stringify(o)} ${start} ${end - start} ${['format', 'format', 'format', 'parts', 'range', 'parts of a range', 'options', 'Temporal'][kind]}`, result);
  }
}

const args = process.argv.slice(2);
if (args[0] === '--child') { child(args[4].split(','), +args[1], +args[2], +args[3]); process.exit(0); }

const o = { count: 20000, seed: 1, bin: './bode', node: process.execPath, jobs: 2, show: 20 }, wanted = [];
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('--')) { wanted.push(args[i]); continue; }
  const name = args[i].slice(2);
  if (!Object.hasOwn(o, name)) throw new Error(`unknown option ${args[i]}`);
  o[name] = typeof o[name] === 'number' ? +args[++i] : args[++i];
}
const run = (bin, locales, seed, count, from) => new Promise((resolve) => {
  const p = spawn(path.resolve(bin), [fileURLToPath(import.meta.url), '--child', seed, count, from, locales.join(',')], { stdio: ['ignore', 'pipe', 'pipe'] }), out = [], err = [];
  p.stdout.on('data', (d) => out.push(d)); p.stderr.on('data', (d) => err.push(d));
  p.on('close', (code, signal) => resolve({ lines: Buffer.concat(out).toString().split('\n').slice(0, -1), failed: code === 0 ? undefined : `${signal ?? code} ${Buffer.concat(err).toString().trim().split('\n').slice(0, 5).join(' ')}` }));
});
function allLocales() {
  const module = { exports: {} };
  new Function('module', readFileSync(new URL('../lib/internal/intl/shared.js', import.meta.url), 'utf8'))(module);
  return module.exports.locales.split('|').flatMap((line) => { const [language, ...rest] = line.split(' '); return [language, ...rest.map((r) => `${language}-${r}`)]; });
}
const locales = wanted.length ? wanted : allLocales(), blocks = [], SIZE = 40;
for (let i = 0; i < locales.length; i += SIZE) blocks.push(locales.slice(i, i + SIZE));
let tried = 0, different = 0, crashes = 0;
await Promise.all(Array.from({ length: o.jobs }, async () => {
  for (let block; (block = blocks.pop()) !== undefined;) {
    const seed = o.seed + blocks.length, count = Math.ceil(o.count / Math.ceil(locales.length / SIZE)), total = block.length * USUAL.length + count, ours = await run(o.bin, block, seed, count, 0), theirs = [];
    // V8 stops the process on a few patterns that lose the year; it goes on behind these
    while (theirs.length < total) {
      const { lines, failed } = await run(o.node, block, seed, count, theirs.length);
      theirs.push(...lines);
      if (failed === undefined) break;
      if (!failed.startsWith('SIG')) throw new Error(`Node failed: ${failed}`);
      theirs.push(undefined);
      crashes++;
    }
    tried += theirs.length;
    if (ours.failed !== undefined) { different++; console.log(`bode failed: ${ours.failed}, after ${ours.lines.at(-1)}`); }
    for (let i = 0; i < ours.lines.length; i++) {
      if (theirs[i] === undefined || theirs[i] === ours.lines[i]) continue;
      if (different++ >= o.show) continue;
      const at = theirs[i].indexOf(' => ');
      console.log(`${theirs[i].slice(0, at)}\n  Node: ${theirs[i].slice(at + 4)}\n  bode: ${ours.lines[i].slice(at + 4)}`);
    }
  }
}));
console.log(`${tried} formats, ${different} different${crashes ? `, ${crashes} left out as they stop Node` : ''}`);
process.exit(different ? 1 : 0);
