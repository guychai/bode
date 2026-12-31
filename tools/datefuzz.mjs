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
import { fileURLToPath } from 'node:url';
import { compare, dice, print } from './localefuzz.mjs';

const CALENDARS = [undefined, 'buddhist', 'chinese', 'coptic', 'dangi', 'ethioaa', 'ethiopic', 'gregory', 'hebrew', 'indian', 'islamic-civil', 'islamic-tbla', 'islamic-umalqura', 'iso8601', 'japanese', 'persian', 'roc'];
const USUAL = [{}, { dateStyle: 'full', timeStyle: 'full' }, { dateStyle: 'long' }, { dateStyle: 'medium', timeStyle: 'short' }, { dateStyle: 'short' }, { year: 'numeric', month: '2-digit', day: '2-digit' }, { month: 'short', day: 'numeric', hour: 'numeric' },
  { era: 'short' }, { weekday: 'short', hour: '2-digit', minute: '2-digit', dayPeriod: 'short' }, { year: '2-digit', month: 'long' }, { month: 'numeric', day: 'numeric' }, { minute: 'numeric', fractionalSecondDigits: 2 }, { year: 'numeric', month: 'narrow', day: 'numeric', weekday: 'narrow' }];
const ZONES = ['UTC', 'America/New_York', 'Asia/Kolkata', 'Europe/Berlin', '+05:30'], ALL_ZONES = Intl.supportedValuesOf('timeZone'), CYCLES = ['h11', 'h12', 'h23', 'h24'], names = ['long', 'short', 'narrow'], digits = ['numeric', '2-digit'];

/** Random options. Each field is there once in `often`, on average. */
function options({ below, of }) {
  const o = {}, maybe = (name, values, often) => { if (below(often) === 0) o[name] = of(values); };
  if (below(4) === 0) for (const name of ['dateStyle', 'timeStyle']) maybe(name, ['full', 'long', 'medium', 'short'], 2);
  else {
    maybe('weekday', names, 4); maybe('era', names, 8); maybe('year', digits, 2); maybe('month', [...digits, ...names], 2); maybe('day', digits, 2); maybe('dayPeriod', names, 8);
    maybe('hour', digits, 3); maybe('minute', digits, 3); maybe('second', digits, 4); maybe('fractionalSecondDigits', [1, 2, 3], 9); maybe('timeZoneName', ['short', 'long', 'shortOffset', 'longOffset', 'shortGeneric', 'longGeneric'], 4);
  }
  maybe('hour12', [true, false], 6); maybe('hourCycle', CYCLES, 6); maybe('calendar', CALENDARS.slice(1), 2); maybe('numberingSystem', ['latn', 'deva', 'hanidec', 'thai'], 20);
  o.timeZone = of(o.timeZoneName !== undefined && below(3) ? ALL_ZONES : ZONES);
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

await compare(fileURLToPath(import.meta.url), USUAL.length, child);
