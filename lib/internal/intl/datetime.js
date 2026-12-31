'use strict';
// Intl.DateTimeFormat: options are turned into a pattern (see patterns.js), whose letters are then filled in.
const { append, adopt, slotsOf, define, getOption, numberOption, coerceOptions, canonicalizeList, resolveLocale, dataFor, supportedLocalesOf, isType, isNumberingSystem, digitsOf, hoursOf, firstDayOf, leastDaysOf, likelyRegionOf } = require('internal/intl/locale');
const { legacy, unwrap, allocate, join, lookup, native, copy } = require('internal/intl/number');
const { canonicalZone, zoneNameAt, hereName, genericName, offsetAt, defaultZone } = require('internal/intl/zones');
const { calendars, isCalendar, calendarOf, fieldsOf, yearOfWeek, ownNumber } = require('internal/intl/calendar');
const { find, merged, Generator, Range, skeletonOf, glueOf, fill, piecesOf, isLetter, periods, dayPeriodsOf, regenerated } = require('internal/intl/patterns'), { chainOf } = require('internal/intl/chains'), numerals = require('internal/intl/numerals');

const DATE = ['weekday', 'year', 'month', 'day'], TIME = ['dayPeriod', 'hour', 'minute', 'second', 'fractionalSecondDigits'];
const named = ['narrow', 'short', 'long'], numeric = ['2-digit', 'numeric'], styles = ['full', 'long', 'medium', 'short'];

// ---- patterns

const letters = { h11: 'K', h12: 'h', h23: 'H', h24: 'k' }, cycles = { K: 'h11', h: 'h12', H: 'h23', k: 'h24' };
const names = (letter, short = 3) => ({ narrow: letter.repeat(5), long: letter.repeat(4), short: letter.repeat(short) }), numbers = (letter) => ({ '2-digit': letter + letter, numeric: letter });
/** The options that ask for a field, in V8's order, with what stands for each value in a skeleton. The hours come in between. */
const before = { __proto__: null, weekday: names('E'), era: names('G'), year: numbers('y'), month: { ...names('M'), ...numbers('M') }, day: numbers('d'), dayPeriod: names('B', 1) };
const after = { __proto__: null, minute: numbers('m'), second: numbers('s') }, zones = { long: 'zzzz', short: 'z', longOffset: 'OOOO', shortOffset: 'O', longGeneric: 'vvvv', shortGeneric: 'v' };
function skeletonFor(f, cycle) {
  let out = '';
  for (const k of Object.keys(before)) if (f[k] !== undefined) out += before[k][f[k]];
  if (f.hour !== undefined) out += letters[cycle].repeat(f.hour === '2-digit' ? 2 : 1);
  for (const k of Object.keys(after)) if (f[k] !== undefined) out += after[k][f[k]];
  return out + 'S'.repeat(f.fractionalSecondDigits ?? 0) + (f.timeZoneName === undefined ? '' : zones[f.timeZoneName]);
}
/** The same pattern with the hours of a cycle. */
function withHours(pattern, cycle) {
  if (cycle === undefined) return pattern;
  let out = '';
  for (const piece of piecesOf(pattern)) out += 'hHkK'.includes(piece[0]) ? (out.endsWith('d') ? ' ' : '') + letters[cycle].repeat(piece.length) : piece;
  return out;
}
const cycleIn = (pattern) => { for (const piece of piecesOf(pattern)) if ('hHkK'.includes(piece[0])) return cycles[piece[0]]; return undefined; };
const generators = new Map();
/** What chooses the patterns for a format where `hour` is the letter of the usual hours. */
function generatorFor(s, hour, standard = true) {
  const key = `${s.chain[0]} ${s.type} ${s.ca} ${hour}${s.decimal}${standard}`;
  let generator = generators.get(key);
  if (generator === undefined) { if (generators.size > 30) generators.clear(); generators.set(key, generator = new Generator(s.chain, s.type, s.ca, hour, s.decimal, standard)); }
  return generator;
}
/** The pattern of the styles. */
function stylePattern(s) {
  const own = find(s.chain, `${s.ca}/DateTimePatterns`) ?? find(s.chain, 'gregorian/DateTimePatterns'), { dateStyle, timeStyle } = s, at = styles.indexOf(dateStyle);
  const date = dateStyle && own[4 + at], text = (v) => (typeof v === 'string' ? v : v[0]);
  if (date && typeof date !== 'string') s.override = date[1];
  if (timeStyle === undefined) return text(date);
  const i = styles.indexOf(timeStyle), time = s.hasHours || regenerated.has(s.tag) ? generatorFor(s, s.hour, false).pattern(['jmmsszzzz', 'jmmssz', 'jmmss', 'jmm'][i]) : text(own[i]);
  const pattern = date === undefined ? time : fill(glueOf(s.chain, s.ca, at), time, text(date));
  if (cycleIn(pattern) === s.hourCycle) return pattern;
  s.override = undefined;
  return withHours(generatorFor(s, s.hour).pattern(skeletonOf(pattern).replace(/[abB]/g, '').replace(/[hHkK]/g, letters[s.hourCycle]), true), s.hourCycle);
}

// ---- names

const WIDTHS = { 3: 'abbreviated', 4: 'wide', 5: 'narrow' }, AM_PM = { 3: 'AmPmMarkersAbbr', 4: 'AmPmMarkers', 5: 'AmPmMarkersNarrow' };
/** V8 shows a narrow no-break space as a space, as many programs look for one. */
const spaces = (v) => (typeof v === 'string' ? (v.includes('\u202f') ? v.replaceAll('\u202f', ' ') : v) : Array.isArray(v) ? v.map(spaces) : v === undefined ? v : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, spaces(x)])));
const nameLists = new Map();
/** The names that a field of a pattern has them from, or undefined if it is a number. */
function namesFor(s, letter, count) {
  const width = Math.min(Math.max(count, 3), 5), key = `${s.chain[0]} ${s.ca} ${letter}${width}`;
  if (nameLists.has(key)) return nameLists.get(key);
  let list;
  const at = (place) => find(s.chain, place);
  switch (letter) {
    case 'M': case 'L': {
      const place = `${letter === 'M' ? 'format' : 'stand-alone'}/${WIDTHS[width]}`;
      list = { names: at(`${s.ca}/monthNames/${place}`), leap: at(`${s.ca}/monthPatterns/${place}`)?.leap };
      break;
    }
    case 'E': case 'c': case 'e': list = at(`${s.ca}/dayNames/${letter === 'c' ? 'stand-alone' : 'format'}/${WIDTHS[width]}`); break;
    case 'G': // (ICU has no eras for ISO dates, but for a narrow one before the first year)
      list = s.ca === 'iso8601' ? (width === 5 ? [at('gregorian/eras/narrow/0')] : []) : merged(s.chain, `${s.ca}/eras/${WIDTHS[width]}`); break;
    case 'U': list = at(`${s.ca}/cyclicNameSets/years/format/abbreviated`); break;
    case 'a': list = at(`gregorian/${AM_PM[width]}`); break;
    case 'B': case 'b': list = { __proto__: null, ...at('gregorian/dayPeriod/format/abbreviated'), ...at(`gregorian/dayPeriod/format/${WIDTHS[width]}`) }; break;
    default:
  }
  nameLists.set(key, list = spaces(list));
  return list;
}
const compiled = new Map();
/** A pattern taken apart: { tokens, minutes, seconds }, where a token is a text, or a field with its names. */
function compile(s, pattern, override) {
  const key = `${s.chain[0]} ${s.ca} ${override}|${pattern}`;
  let out = compiled.get(key);
  if (out !== undefined) return out;
  const tokens = [], numerals = { __proto__: null };
  let text = '', quoted = false;
  const flush = () => { if (text !== '') { append(tokens, { letter: undefined, text: spaces(text), plain: false }); text = ''; } };
  for (let i = 0; i < pattern.length;) {
    const c = pattern[i];
    if (c === "'") { if (pattern[i + 1] === "'") { text += "'"; i += 2; } else { quoted = !quoted; i++; } continue; }
    if (quoted || !isLetter(c)) { text += c; i++; continue; }
    let count = 1;
    while (pattern[i + count] === c) count++;
    flush();
    append(tokens, { letter: c, count, names: namesFor(s, c, count), numerals: undefined, plain: false });
    i += count;
  }
  flush();
  // numbers in the digits of a script of their own
  if (override !== undefined && !override.includes('=')) for (const c of 'yMdLU') numerals[c] = override;
  else if (override !== undefined) for (const part of override.split(';')) numerals[part[0]] = part.slice(2);
  else if (s.ca === 'japanese' && s.chain[0].startsWith('ja') && pattern.includes('年')) numerals.y = 'jpanyear';
  const has = (letter) => tokens.some((t) => t.letter === letter);
  for (const t of tokens) if (t.letter !== undefined) { t.numerals = numerals[t.letter]; t.plain = t.numerals === undefined && 'yMLdhHKkms'.includes(t.letter) && (t.count < 3 || !'ML'.includes(t.letter)); }
  out = { __proto__: null, tokens, minutes: has('m'), seconds: has('s') };
  if (compiled.size > 200) compiled.clear();
  compiled.set(key, out);
  return out;
}

function setUp(locales, options, required, defaults, zone) {
  const requested = canonicalizeList(locales, 'Intl.DateTimeFormat'), s = { __proto__: null, kind: 'DateTimeFormat', asked: undefined, override: undefined }, f = { __proto__: null };
  let missing = '';
  options = coerceOptions(options);
  getOption(options, 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
  const type = (name) => { const v = getOption(options, name, 'string'); if (v !== undefined && !isType(v)) throw new RangeError(`Invalid ${name} : ${v}`); return v; };
  const calendar = type('calendar'), nu = type('numberingSystem'), hour12 = getOption(options, 'hour12', 'boolean');
  let cycle = getOption(options, 'hourCycle', 'string', ['h11', 'h12', 'h23', 'h24']);
  if (hour12 !== undefined) cycle = undefined;
  const r = resolveLocale('DateTimeFormat', requested, { ca: calendar, nu }, { ca: isCalendar, nu: isNumberingSystem, hc: (v) => /^h(?:11|12|23|24)$/.test(v) });
  s.locale = r.locale;
  s.calendar = r.ca ?? calendarOf(r.dataLocale);
  s.data = dataFor(r.dataLocale);
  s.chain = chainOf(r.dataLocale);
  s.tag = r.dataLocale;
  s.ca = calendars[s.calendar]; // as ICU calls it
  s.type = r.ca === undefined ? find(s.chain, 'default') : s.ca; // the calendar whose patterns are used, which is not always the same (uz-Arab)
  s.numberingSystem = r.nu ?? s.data.numberingSystem;
  s.digits = digitsOf(s.numberingSystem);
  s.decimal = numerals.signsOf(s.chain, s.numberingSystem)[numerals.DECIMAL];
  let timeZone = options.timeZone;
  if (timeZone !== undefined && zone !== undefined) throw new TypeError(`Invalid time zone specified: ${zone}`);
  if (timeZone === undefined) { s.timeZone = zone === undefined ? defaultZone() : canonicalZone(zone); s.zone = zone; }
  else { timeZone = s.zone = `${timeZone}`; s.timeZone = canonicalZone(timeZone); if (s.timeZone === undefined) throw new RangeError(`Invalid time zone specified: ${timeZone}`); }
  const read = (name, values) => { const v = getOption(options, name, 'string', values); if (v !== undefined) f[name] = v; };
  read('weekday', named); read('era', named); read('year', numeric); read('month', ['2-digit', 'numeric', 'narrow', 'short', 'long']); read('day', numeric);
  read('dayPeriod', named); read('hour', numeric); read('minute', numeric); read('second', numeric);
  const digits = numberOption(options.fractionalSecondDigits, 1, 3, undefined, 'fractionalSecondDigits');
  if (digits !== undefined) f.fractionalSecondDigits = digits;
  read('timeZoneName', ['short', 'long', 'shortOffset', 'longOffset', 'shortGeneric', 'longGeneric']);
  getOption(options, 'formatMatcher', 'string', ['basic', 'best fit'], 'best fit');
  s.dateStyle = getOption(options, 'dateStyle', 'string', styles);
  s.timeStyle = getOption(options, 'timeStyle', 'string', styles);
  if (s.dateStyle !== undefined || s.timeStyle !== undefined) {
    const extra = Object.keys(f)[0];
    if (extra !== undefined) throw new TypeError('Invalid option : option');
    if (required === 'date' && s.timeStyle !== undefined) throw new TypeError('Invalid option : timeStyle');
    if (required === 'time' && s.dateStyle !== undefined) throw new TypeError('Invalid option : dateStyle');
  } else {
    s.asked = f;
    const wanted = [...(required === 'time' ? [] : DATE), ...(required === 'date' ? [] : TIME)];
    if (wanted.every((k) => f[k] === undefined)) missing = (defaults === 'time' ? '' : 'yMd') + (defaults === 'date' ? '' : 'jms');
  }
  // the tag's own hours count for some things even where an option says otherwise
  const given = r.hc, usual = given ?? hoursOf(r.dataLocale), twelve = usual === 'h11' || usual === 'h12';
  const cycle12 = hour12 === undefined ? cycle ?? usual : hour12 ? (twelve ? usual : /-JP$/.test(r.dataLocale) ? 'h11' : 'h12') : twelve ? 'h23' : usual;
  if (hour12 !== undefined || cycle !== undefined) s.askedCycle = cycle12;
  // STANDARD: the hours of the tag count for nothing in the styles if an option asks for others. V8 takes the width of the tag's hours: 02:12 PM for en-u-hc-h23 with hour12.
  s.hasHours = given !== undefined && !(s.timeStyle !== undefined && cycle12 !== given);
  s.hour = letters[given !== undefined && !s.hasHours ? hoursOf(r.dataLocale) : usual];
  if (s.dateStyle !== undefined || s.timeStyle !== undefined) {
    s.hourCycle = s.timeStyle === undefined ? undefined : cycle12;
    s.pattern = stylePattern(s);
  } else {
    s.hourCycle = f.hour === undefined ? undefined : cycle12;
    s.pattern = withHours(generatorFor(s, s.hour).pattern(skeletonFor(f, cycle12) + missing.replace('j', letters[cycle12]), true), s.hourCycle);
  }
  if (given !== undefined && (hour12 !== undefined || cycle !== undefined) && s.hourCycle !== given) s.locale = s.locale.replace(/-hc-h\d\d/, '').replace(/-u$/, '');
  s.format = compile(s, s.pattern, s.override);
  return s;
}

// ---- formatting

/** The fields of a day, and of a time in it, in the calendar of a format. */
function fieldsOn(s, day, ms, time, offset) {
  const at = fieldsOf(s.calendar, day);
  at.weekday = (((day + 4) % 7) + 7) % 7;
  at.hour = Math.floor(ms / 3600000); at.minute = Math.floor(ms / 60000) % 60; at.second = Math.floor(ms / 1000) % 60; at.ms = ms % 1000;
  at.time = time; at.offset = offset; at.dayNumber = day;
  return at;
}
/** The fields of a time in the zone of a format. */
function fieldsAt(s, time) {
  const offset = offsetAt(s.timeZone, time), local = time + offset * 1000, day = Math.floor(local / 864e5);
  return fieldsOn(s, day, local - day * 864e5, time, offset);
}
const two = (n) => `${n}`.padStart(2, '0');
function offsetName(s, offset, long) {
  const [zero, behind, ahead, separator, exact = behind] = s.data.zones.gmt;
  if (offset === 0 && !long) return native(zero, s.digits);
  const abs = Math.abs(offset), h = Math.floor(abs / 3600), m = Math.floor(abs / 60) % 60, sec = abs % 60;
  const text = `${long ? two(h) : h}${long || m || sec ? separator + two(m) : ''}${sec ? separator + two(sec) : ''}`;
  return native((offset >= 0 ? ahead : long || m || sec ? exact : behind).replace('{0}', text), s.digits);
}
function zoneName(s, at, kind) {
  const long = kind.startsWith('long');
  if (!kind.endsWith('Offset')) {
    const found = kind.endsWith('Generic')
      ? genericName(s.chain, s.zone, s.timeZone, at.time, long, likelyRegionOf(s.tag), (country) => lookup(s.data.display.regions, country) ?? country)
      : zoneNameAt(s.chain, s.zone, s.timeZone, at.time, long);
    if (found) return found;
  }
  return offsetName(s, at.offset, long);
}
/** The sign of a year before the first one of a calendar without an era for it. */
const minusOf = (s) => numerals.signsOf(s.chain, s.numberingSystem)[numerals.MINUS];
const types = {
  __proto__: null, G: 'era', y: 'year', Y: 'year', u: 'year', r: 'relatedYear', U: 'yearName', M: 'month', L: 'month', d: 'day', E: 'weekday', c: 'weekday', e: 'weekday', a: 'dayPeriod', b: 'dayPeriod', B: 'dayPeriod',
  h: 'hour', H: 'hour', k: 'hour', K: 'hour', m: 'minute', s: 'second', S: 'fractionalSecond', z: 'timeZoneName', v: 'timeZoneName', O: 'timeZoneName',
};
/** The text for a field of a pattern (`within` says whether there are minutes and seconds beside it). */
function textOf(s, t, at, within) {
  const { letter, count } = t, number = (n) => (t.numerals !== undefined ? n < 0 && t.numerals !== 'hebr' ? minusOf(s) + -n : ownNumber(t.numerals, n) : (n < 0 || Object.is(n, -0) ? minusOf(s) : '') + native(`${Math.abs(n)}`.padStart(count, '0'), s.digits));
  switch (letter) {
    case 'y': return number(count === 2 && t.numerals === undefined ? at.year % 100 : at.year);
    case 'M': case 'L': {
      const text = count < 3 ? number(at.number) : t.names.names[at.month];
      if (!at.leap) return text;
      const leap = count < 3 ? find(s.chain, `${s.ca}/monthPatterns/numeric/all/leap`) : t.names.leap;
      return leap === undefined ? text : leap.replace('{0}', () => text);
    }
    case 'Y': { const year = yearOfWeek(s.calendar, at.dayNumber, at.weekday, firstDayOf(s.tag), leastDaysOf(s.tag)); return number(count === 2 ? year % 100 : year); }
    case 'u': return number(at.related);
    case 'r': return number(at.related);
    case 'U': return t.names?.[at.year - 1] ?? number(at.year);
    case 'd': return number(at.day);
    case 'E': return t.names[at.weekday];
    case 'c': case 'e': return count < 3 ? number(((at.weekday + 7 - firstDayOf(s.tag)) % 7) + 1) : t.names[at.weekday];
    case 'G': return s.ca === 'chinese' || s.ca === 'dangi' ? native(`${at.era}`, s.digits) : t.names[at.era] ?? '';
    case 'h': return number(at.hour % 12 || 12);
    case 'K': return number(at.hour % 12);
    case 'H': return number(at.hour);
    case 'k': return number(at.hour || 24);
    case 'm': return number(at.minute);
    case 's': return number(at.second);
    case 'S': return native(`${at.ms}`.padStart(3, '0').padEnd(count, '0').slice(0, count), s.digits);
    case 'a': return t.names[at.hour < 12 ? 0 : 1];
    case 'b': case 'B': {
      const full = at.hour % 12 === 0 && !(within.minutes && at.minute) && !(within.seconds && at.second), { hour } = at;
      let text;
      if (letter === 'b') text = full && hour === 12 ? t.names.noon : undefined;
      else {
        const rule = dayPeriodsOf(s.tag);
        // (midnight counts, but its name is not used)
        if (rule !== undefined) text = (full && hour === 12 && rule.includes('n', 24) ? t.names.noon : undefined) ?? t.names[periods[rule[hour]]];
      }
      return text ?? namesFor(s, 'a', count)[hour < 12 ? 0 : 1];
    }
    case 'z': return zoneName(s, at, count < 4 ? 'short' : 'long');
    case 'v': return zoneName(s, at, count < 4 ? 'shortGeneric' : 'longGeneric');
    case 'O': return zoneName(s, at, count < 4 ? 'shortOffset' : 'longOffset');
    default: return '';
  }
}
/** The parts of a time, with `source` if there is one. */
function partsAt(s, format, at, source) {
  const out = [], put = (type, value) => { if (value !== '') append(out, source === undefined ? { type, value } : { type, value, source }); };
  let literal = ''; // (a field may be empty, and then what is around it is one text)
  for (const t of format.tokens) {
    if (t.letter === undefined) { literal += t.text; continue; }
    const value = textOf(s, t, at, format);
    if (value === '') continue;
    put('literal', literal);
    literal = '';
    put(types[t.letter], value);
  }
  put('literal', literal);
  return out;
}
/** The number that a plain field shows, or -1 if that is not all there is to say. */
function numberIn({ letter, count }, at) {
  switch (letter) {
    case 'y': return count === 2 && at.year >= 0 ? at.year % 100 : at.year;
    case 'M': case 'L': return at.leap ? -1 : at.number;
    case 'd': return at.day;
    case 'h': return at.hour % 12 || 12;
    case 'H': return at.hour;
    case 'K': return at.hour % 12;
    case 'k': return at.hour || 24;
    case 'm': return at.minute;
    default: return at.second;
  }
}
/** What format() gives for a time. */
function formatted(s, format, at) {
  const { tokens } = format, { digits } = s;
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.letter === undefined) { out += t.text; continue; }
    if (t.plain && digits === undefined) {
      const n = numberIn(t, at);
      if (n >= 0 && t.count < 3) { out += n < 10 && t.count === 2 ? `0${n}` : n; continue; }
    }
    out += textOf(s, t, at, format);
  }
  return out;
}
function timeValue(t) {
  if (!(Math.abs(t) <= 8.64e15)) throw new RangeError('Invalid time value');
  return Math.trunc(t) + 0;
}

// ---- objects of Temporal

const T_TIME = 1, T_ZONED = 3, T_DURATION = 4, T_INSTANT = 5, T_YEAR_MONTH = 6, T_MONTH_DAY = 7;
const EACH = 'EcGyMLdhHkKjmsBbaS', kept = { __proto__: null, 0: 'EcGyMLd', [T_TIME]: 'hHkKjmsBbaS', 2: EACH, [T_YEAR_MONTH]: 'GyML', [T_MONTH_DAY]: 'MLd' }, usualFields = { __proto__: null, 0: 'Mdy', [T_TIME]: 'jms', 2: 'Mdjmsy', [T_INSTANT]: 'Mdjmsy', [T_YEAR_MONTH]: 'My', [T_MONTH_DAY]: 'Md' };
const alike = { __proto__: null, L: 'M', h: 'j', H: 'j', k: 'j', K: 'j', O: 'z', v: 'z' }, lettersOf = { __proto__: null, weekday: 'Ec', era: 'G', year: 'y', month: 'ML', day: 'd', dayPeriod: 'Bb', hour: 'HhKk', minute: 'm', second: 's', timeZoneName: 'zOv', fractionalSecondDigits: 'S' };
const only = (text, letters) => { let out = ''; for (const c of text) if (letters.includes(c)) out += c; return out; };
/** The skeleton for objects of a class, made from that of `s`; empty if there is nothing to show. (V8's GetSkeletonForPatternKind) */
function skeletonOfKind(s, kind) {
  const whole = skeletonOf(s.pattern), { asked } = s;
  if (asked === undefined) {
    if (kind === T_INSTANT) return whole;
    if (kind !== 2 && (kind === T_TIME ? s.timeStyle : s.dateStyle) === undefined) return '';
    return only(whole, kept[kind]);
  }
  let own = '';
  for (const k of Object.keys(asked)) own += lettersOf[k];
  const from = only(whole, own), all = kind === T_INSTANT, required = kept[kind] ?? EACH;
  let out = all ? from : (kind === T_TIME || kind === T_MONTH_DAY ? '' : only(from, 'G')) + (kind === T_TIME || kind === 2 ? only(from, 'hHkK') : ''), found = false, last;
  for (const c of from) {
    if (required.includes(c)) { if (last !== c) out = out.replaceAll(c, ''); out += c; if (c !== 'G') found = true; } // STANDARD: an era alone does not replace the usual fields; in V8 it does
    last = c;
  }
  if (found) return out;
  if (!all && [...DATE, ...TIME].some((k) => asked[k] !== undefined)) return '';
  out += usualFields[kind];
  return all && s.zone !== undefined && s.zoned && !/[zOv]/.test(out) ? `${out}z` : out;
}
/** The format for objects of a class: { format }, or null if it leaves nothing to show. */
function formatFor(s, kind) {
  let skeleton = skeletonOfKind(s, kind);
  if (skeleton === '') return null;
  // STANDARD: a style stays as it is if it has nothing that such an object lacks. V8 makes a pattern of its fields, which can look different (1970/1/1 for 1970年1月1日).
  // (fields may stand behind the part of a pattern that skeletons are made of, as in the long dates of Toki Pona)
  if (s.asked === undefined && skeleton === skeletonOf(s.pattern) && !(kind in kept && piecesOf(s.pattern).some((p) => isLetter(p[0]) && !kept[kind].includes(p[0])))) return { skeleton, format: s.format };
  // STANDARD: hours that are there without being asked for are those of the options hour12 and hourCycle. V8 takes the language's.
  if (s.asked !== undefined && s.askedCycle !== undefined && skeleton.includes('j')) {
    skeleton = skeleton.replace('j', letters[s.askedCycle]);
    return { skeleton, format: compile(s, withHours(generatorFor(s, s.hour).pattern(skeleton, true), s.askedCycle)) };
  }
  return { skeleton, format: compile(s, generatorFor(s, s.hour).pattern(skeleton)) };
}
/** What a format is to show: for objects of Temporal their parts, for all else a time. */
function valueOf(value) {
  if (value !== null && typeof value === 'object') { const parts = sys.temporal(0, value); if (parts !== undefined && parts[0] !== T_DURATION) return { object: value, parts }; }
  return value === undefined ? Date.now() : Number(value);
}
/** What shows a value, the value's fields, and the class of an object of Temporal. */
function resolve(s, value) {
  if (typeof value === 'number') return [s.format, fieldsAt(s, timeValue(value)), undefined];
  const [kind, calendar, , localDay, ms, time] = value.parts, unusable = () => new TypeError(`Invalid argument for Temporal ${Object.prototype.toString.call(value.object)}`);
  if (kind === T_ZONED) throw unusable();
  if (kind !== T_INSTANT && kind !== T_TIME && calendar !== s.calendar && (calendar !== 'iso8601' || kind === T_YEAR_MONTH || kind === T_MONTH_DAY)) throw new RangeError('Mismatched calendars.');
  const known = (s.formats ??= [])[kind] ??= formatFor(s, kind) ?? 0;
  if (known === 0) throw unusable();
  // STANDARD: the time zone does not count for plain objects. In V8 a time that a zone skips becomes a later one.
  return [known.format, kind === T_INSTANT ? fieldsAt(s, time) : fieldsOn(s, localDay, ms, 0, 0), kind];
}
function formatParts(s, value) {
  const [format, at] = resolve(s, valueOf(value));
  return partsAt(s, format, at);
}
function formatText(s, value) {
  const [format, at] = resolve(s, valueOf(value));
  return formatted(s, format, at);
}
/** toLocaleString() of the classes of Temporal. */
function temporalToLocale(object, locales, options) {
  const parts = sys.temporal(0, object), kind = parts === undefined ? T_DURATION : parts[0];
  if (kind === T_DURATION) return new (require('internal/intl/others').DurationFormat)(locales, options).format(object);
  if (kind !== T_ZONED) return formatText(setUp(locales, options, ...(kind === T_TIME ? ['time', 'time'] : kind === 2 || kind === T_INSTANT ? ['any', 'all'] : ['date', 'date'])), object);
  const [, calendar, zone, , , epoch] = parts, s = setUp(locales, options, 'any', 'all', zone);
  if (calendar !== 'iso8601' && calendar !== s.calendar) throw new RangeError('Mismatched calendars.');
  s.zoned = true;
  return formatted(s, formatFor(s, T_INSTANT).format, fieldsAt(s, epoch));
}

/** The largest field that two times differ in, as patterns call it. */
function difference(a, b) {
  if (a.era !== b.era) return 'G';
  if (a.year !== b.year) return 'y';
  if (a.month !== b.month) return 'M';
  if (a.day !== b.day) return 'd';
  if (a.hour < 12 !== b.hour < 12) return 'a';
  return a.hour !== b.hour ? 'h' : a.minute !== b.minute ? 'm' : a.second !== b.second ? 's' : a.ms !== b.ms ? 'S' : undefined;
}
/** The parts of two times, or undefined if one says it all. As in ICU a time reaches from the first field that comes twice to the last. */
function between(s, kind, a, b) {
  const ranges = (s.ranges ??= [])[kind ?? 3] ??= new Range(generatorFor(s, letters[s.hourCycle ?? (kind === undefined ? undefined : s.askedCycle)] ?? s.hour), kind === undefined ? skeletonOf(s.pattern) : s.formats[kind].skeleton);
  const halves = ranges.between(difference(a, b));
  if (halves === undefined) return undefined;
  const parts = [], fields = [];
  let length = 0, literal = '';
  const add = (type, value) => { append(parts, { type, value, from: length, to: length + value.length }); length += value.length; }, flush = () => { if (literal !== '') { add('literal', literal); literal = ''; } };
  for (const [text, which] of halves) {
    if (which === undefined) { literal += spaces(fill(text)); continue; }
    const format = compile(s, text);
    for (const t of format.tokens) {
      if (t.letter === undefined) { literal += t.text; continue; }
      const value = textOf(s, t, which === 0 ? a : b, format);
      if (value === '') continue;
      flush();
      append(fields, [t.letter, length, length + value.length]);
      add(types[t.letter], value);
    }
  }
  flush();
  const first = [Infinity, 0], second = [Infinity, 0], widen = (span, [, from, to]) => { span[0] = Math.min(span[0], from); span[1] = Math.max(span[1], to); };
  for (let i = 0; i < fields.length; i++) for (let j = i + 1; j < fields.length; j++) if (fields[i][0] === fields[j][0]) { widen(first, fields[i]); widen(second, fields[j]); break; }
  if (first[1] === 0) return undefined;
  const spans = (halves.find((h) => h[1] !== undefined)[1] === 0 ? ['startRange', 'endRange'] : ['endRange', 'startRange']), within = (span, p) => p.from >= span[0] && p.to <= span[1];
  return parts.map((p) => ({ type: p.type, value: p.value, source: within(first, p) ? spans[0] : within(second, p) ? spans[1] : 'shared' }));
}
function rangeOf(s, x, y, single) {
  if (x === undefined || y === undefined) throw new TypeError('startDate or endDate cannot be undefined');
  x = valueOf(x); y = valueOf(y);
  if (typeof x !== typeof y || (typeof x === 'object' && x.parts[0] !== y.parts[0])) throw new TypeError(`Invalid argument for Temporal ${typeof x === 'object' ? Object.prototype.toString.call(x.object) : x}`);
  if (typeof x === 'object' && x.parts[1] !== y.parts[1]) throw new RangeError('Mismatched calendars.');
  const [format, a, kind] = resolve(s, x), [, b] = resolve(s, y);
  return between(s, kind, a, b) ?? single(s, format, a, 'shared');
}

function DateTimeFormat(locales = undefined, options = undefined) {
  const self = allocate(new.target, DateTimeFormat);
  adopt(self, new.target, DateTimeFormat, setUp(locales, options, 'any', 'date'));
  return legacy(this, new.target, 'DateTimeFormat', DateTimeFormat, [locales, options]) ?? self;
}
Object.defineProperty(DateTimeFormat, 'length', { value: 0 });
Object.defineProperty(DateTimeFormat, 'prototype', { writable: false });
const own = (value, method) => unwrap(value, 'DateTimeFormat', DateTimeFormat, method);
const order = ['weekday', 'era', 'year', 'month', 'day', 'dayPeriod', 'hour', 'minute', 'second', 'fractionalSecondDigits', 'timeZoneName'];
/** What V8 looks for in a pattern, quoted texts included, and the options that it takes it for. */
const signs = {
  __proto__: null, weekday: 'EEEEE narrow EEEE long EEE short ccccc narrow cccc long ccc short', era: 'GGGGG narrow GGGG long GGG short', year: 'yy 2-digit y numeric',
  month: 'MMMMM narrow MMMM long MMM short MM 2-digit M numeric LLLLL narrow LLLL long LLL short LL 2-digit L numeric', day: 'dd 2-digit d numeric', dayPeriod: 'BBBBB narrow bbbbb narrow BBBB long bbbb long B short b short',
  hour: 'HH 2-digit H numeric hh 2-digit h numeric kk 2-digit k numeric KK 2-digit K numeric', minute: 'mm 2-digit m numeric', second: 'ss 2-digit s numeric',
  timeZoneName: 'zzzz long z short OOOO longOffset O shortOffset vvvv longGeneric v shortGeneric',
};
/** The options that would give the same pattern. */
function resolved({ pattern }) {
  const out = { __proto__: null };
  for (const k of Object.keys(signs)) { const list = signs[k].split(' '); for (let i = 0; i < list.length; i += 2) if (pattern.includes(list[i])) { out[k] = list[i + 1]; break; } }
  let digits = 0;
  for (const c of pattern) if (c === 'S' && digits < 3) digits++;
  if (digits > 0) out.fractionalSecondDigits = digits;
  return out;
}
define(DateTimeFormat.prototype, {
  resolvedOptions() {
    const s = own(this, 'resolvedOptions'), styled = s.dateStyle || s.timeStyle;
    const all = { __proto__: null, ...(styled ? undefined : resolved(s)), locale: s.locale, calendar: s.calendar, numberingSystem: s.numberingSystem, timeZone: s.timeZone || undefined, hourCycle: s.hourCycle, hour12: s.hourCycle && (s.hourCycle === 'h11' || s.hourCycle === 'h12'), dateStyle: s.dateStyle, timeStyle: s.timeStyle };
    return copy(all, ['locale', 'calendar', 'numberingSystem', 'timeZone', 'hourCycle', 'hour12', ...order, 'dateStyle', 'timeStyle']);
  },
  formatToParts(date) { return formatParts(slotsOf(this, 'DateTimeFormat', 'formatToParts'), date); },
  get format() { const s = own(this, 'get format'); return (s.bound ??= Object.defineProperty((date) => formatText(s, date), 'name', { value: '' })); },
  formatRange(startDate, endDate) { const parts = rangeOf(slotsOf(this, 'DateTimeFormat', 'formatRange'), startDate, endDate, formatted); return typeof parts === 'string' ? parts : join(parts); },
  formatRangeToParts(startDate, endDate) { return rangeOf(slotsOf(this, 'DateTimeFormat', 'formatRangeToParts'), startDate, endDate, partsAt); },
  [Symbol.toStringTag]: 'Intl.DateTimeFormat',
});
define(DateTimeFormat, { supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf('DateTimeFormat', locales, options); } });

const cached = new Map();
let zoneOfCached;
/** Date.prototype.toLocaleString and its relatives. */
function dateToLocale(time, locales, options, required, defaults) {
  if (Number.isNaN(time)) return 'Invalid Date';
  if (options === undefined && (locales === undefined || typeof locales === 'string')) {
    const zone = defaultZone();
    if (zone !== zoneOfCached || cached.size > 50) { cached.clear(); zoneOfCached = zone; }
    let known = cached.get(locales);
    if (known === undefined) cached.set(locales, known = { __proto__: null, all: undefined, date: undefined, time: undefined });
    return formatText(known[defaults] ??= setUp(locales, options, required, defaults), time);
  }
  const s = setUp(locales, options, required, defaults);
  return formatText(s, time);
}
/** The long name of the local zone in Date.prototype.toString, for summer time or not, or its offset. */
function zoneNameOf(summer, offset) {
  const s = setUp(undefined, undefined, 'any', 'all');
  return hereName(s.chain, s.timeZone, summer) || offsetName(s, offset, true);
}
module.exports = { DateTimeFormat, dateToLocale, temporalToLocale, zoneNameOf };
