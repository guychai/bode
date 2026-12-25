'use strict';
// Intl.DateTimeFormat: options are turned into one of CLDR's patterns, whose letters are then filled in.
const { adopt, kinds, define, getOption, numberOption, coerceOptions, canonicalizeList, resolveLocale, dataFor, supportedLocalesOf, isType, isNumberingSystem, digitsOf } = require('internal/intl/locale');
const { legacy, unwrap, allocate, join, native, copy } = require('internal/intl/number');
const { canonicalZone, groupOf, offsetAt, isSummer, defaultZone } = require('internal/intl/zones');

const isCalendar = (name) => name === 'gregory' || name === 'iso8601';
const DATE = ['weekday', 'year', 'month', 'day'], TIME = ['dayPeriod', 'hour', 'minute', 'second', 'fractionalSecondDigits'];
const named = ['narrow', 'short', 'long'], numeric = ['2-digit', 'numeric'];

// ---- patterns: a list of { letter, count } and { text }

const parsed = new Map();
function tokensOf(pattern) {
  let out = parsed.get(pattern);
  if (out !== undefined) return out;
  out = [];
  let text = '', source = 'shared', started = false;
  const flush = () => { if (text !== '') { out.push({ text, source }); text = ''; } };
  for (let i = 0; i < pattern.length;) {
    const c = pattern[i];
    if (c === "'") {
      if (pattern[i + 1] === "'") { text += "'"; i += 2; continue; }
      const end = pattern.indexOf("'", i + 1);
      text += pattern.slice(i + 1, end); i = end + 1;
    } else if (/[A-Za-z]/.test(c)) {
      let n = 1;
      while (pattern[i + n] === c) n++;
      flush();
      out.push({ letter: c, count: n, source });
      i += n;
    } else if (c === '{' || c === '}') {
      flush();
      if (c === '}') source = 'shared'; else { source = started ? 'endRange' : 'startRange'; started = true; }
      i++;
    } else { text += c; i++; }
  }
  flush();
  parsed.set(pattern, out);
  return out;
}
const widths = { long: 4, short: 3, narrow: 5 };
/** Gives the letters of a pattern the widths that were asked for; ranges keep numbers short. */
function adjust(tokens, s, range = false) {
  const { fields: f, data } = s, out = [];
  for (const t of tokens) {
    let { letter, count } = t;
    switch (letter) {
      case undefined: out.push(t); continue;
      case 'y': if (f.year === '2-digit') count = 2; else if (f.year === 'numeric') count = 1; break;
      case 'M': case 'L': case 'N': if (count >= 3) count = widths[f.month] ?? count; else if (f.month === '2-digit' && !range) count = 2; break;
      case 'd': if (f.day === '2-digit' && !range) count = 2; break;
      case 'E': case 'c': case 'e': count = widths[f.weekday] ?? count; break;
      case 'G': count = widths[f.era] ?? 3; break;
      case 'B': count = widths[f.dayPeriod] ?? 3; break;
      case 'h': case 'H':
        letter = { h11: 'K', h12: 'h', h23: 'H', h24: 'k' }[s.hourCycle];
        if (f.hour === '2-digit' && !range) count = 2;
        break;
      case 'a': if (range && f.dayPeriod) { letter = 'B'; count = widths[f.dayPeriod]; } break;
      case 'z': count = 1; break;
      case 's':
        if (f.fractionalSecondDigits) {
          out.push({ letter, count: f.minute ? 2 : count, source: t.source }, { text: s.symbols[0], source: t.source }, { letter: 'S', count: f.fractionalSecondDigits, source: t.source });
          continue;
        }
        break;
      default:
    }
    out.push({ letter, count, source: t.source });
  }
  return out;
}
const monthKind = (month) => (month === undefined ? 0 : month === 'numeric' || month === '2-digit' ? 1 : month === 'long' ? 3 : 2);
const indexOfDate = (f, era = f.era !== undefined) => (f.weekday ? 24 : 0) + (era ? 16 : f.year ? 8 : 0) + monthKind(f.month) * 2 + (f.day ? 1 : 0);
/** The pattern for the time of day; the zone's name is included if there is one. */
function timePattern(s, f = s.fields) {
  const { dates } = s.data, twelve = s.hourCycle === 'h11' || s.hourCycle === 'h12', second = f.second || f.fractionalSecondDigits, zone = f.timeZoneName !== undefined;
  let pattern;
  if (f.hour) {
    const k = second ? 2 : f.minute ? 1 : 0;
    if (zone && !(twelve && f.dayPeriod) && !(f.minute === 'numeric' && !twelve)) return dates.zoned[(twelve ? 0 : 3) + k];
    pattern = f.minute === 'numeric' && s.hourCycle !== 'h24' && !(twelve && f.dayPeriod) ? dates.numericTimes[(twelve ? 0 : 2) + (second ? 1 : 0)] : dates.times[(twelve ? (f.dayPeriod ? 6 : 0) : 3) + k];
  } else if (f.minute && second) pattern = dates.times[9];
  else if (f.minute) pattern = 'm';
  else if (f.second) pattern = 's';
  else if (f.fractionalSecondDigits) pattern = 'S'.repeat(f.fractionalSecondDigits);
  else if (f.dayPeriod) pattern = 'B';
  if (zone) pattern = pattern === undefined ? 'z' : `${pattern} z`;
  return pattern;
}
const glue = (pattern, date, time) => (date === undefined ? time : time === undefined ? date : pattern.replace('{1}', () => date).replace('{0}', () => time));
const glueFor = (s, f = s.fields) => { const k = monthKind(f.month); return s.data.dates.partGlue[f.weekday && !k && !f.day && !f.year ? 4 : k === 3 ? (f.weekday ? 0 : 1) : k === 2 ? 2 : 3]; };
const styles = ['full', 'long', 'medium', 'short'];
function choosePattern(s) {
  const { dates } = s.data, { fields: f } = s;
  if (s.dateStyle || s.timeStyle) {
    const twelve = s.hourCycle === 'h11' || s.hourCycle === 'h12', i = styles.indexOf(s.dateStyle);
    const date = s.dateStyle && dates.dateStyles[i], time = s.timeStyle && dates.timeStyles[twelve ? 0 : 1][styles.indexOf(s.timeStyle)];
    // what the styles stand for, for ranges
    for (const { letter: l, count: n } of [...tokensOf(date ?? ''), ...tokensOf(time ?? '')]) {
      if (l === 'y') f.year = n === 2 ? '2-digit' : 'numeric'; else if ('MLN'.includes(l)) f.month = n === 1 ? 'numeric' : n === 2 ? '2-digit' : n === 3 ? 'short' : 'long'; else if (l === 'd') f.day = n === 2 ? '2-digit' : 'numeric'; else if ('Ece'.includes(l)) f.weekday = n === 3 ? 'short' : 'long';
      else if (l === 'h' || l === 'H') f.hour = n === 2 ? '2-digit' : 'numeric'; else if (l === 'm') f.minute = '2-digit'; else if (l === 's') f.second = '2-digit'; else if (l === 'z') f.timeZoneName = s.timeStyle === 'full' ? 'long' : 'short';
    }
    s.datePattern = date; s.timePattern = time; s.glue = i === -1 ? undefined : dates.styleGlue[i];
  } else {
    const hasDate = f.weekday || f.year || f.month || f.day || f.era;
    s.datePattern = hasDate ? dates.components[indexOfDate(f)] : undefined;
    s.timePattern = timePattern(s);
    s.glue = glueFor(s);
  }
  s.tokens = adjust(tokensOf(glue(s.glue, s.datePattern, s.timePattern)), s);
}

function setUp(locales, options, required, defaults, zone) {
  const requested = canonicalizeList(locales), s = { __proto__: null, kind: 'DateTimeFormat', fields: { __proto__: null } }, f = s.fields;
  options = coerceOptions(options);
  getOption(options, 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
  const type = (name) => { const v = getOption(options, name, 'string'); if (v !== undefined && !isType(v)) throw new RangeError(`Invalid ${name} : ${v}`); return v; };
  const calendar = type('calendar'), nu = type('numberingSystem'), hour12 = getOption(options, 'hour12', 'boolean');
  let cycle = getOption(options, 'hourCycle', 'string', ['h11', 'h12', 'h23', 'h24']);
  if (hour12 !== undefined) cycle = undefined;
  const r = resolveLocale(requested, { ca: calendar, nu, hc: cycle }, { ca: isCalendar, nu: isNumberingSystem, hc: (v) => hour12 === undefined && /^h(?:11|12|23|24)$/.test(v) });
  s.locale = r.locale;
  s.data = dataFor(r.dataLocale);
  s.calendar = r.ca ?? 'gregory';
  s.numberingSystem = r.nu ?? s.data.numberingSystem;
  s.digits = digitsOf(s.numberingSystem);
  s.symbols = s.numberingSystem.startsWith('arab') ? ['٫'] : s.data.numbers.symbols;
  let timeZone = options.timeZone;
  if (timeZone === undefined) s.timeZone = zone ?? defaultZone();
  else { timeZone = `${timeZone}`; s.timeZone = canonicalZone(timeZone); if (s.timeZone === undefined) throw new RangeError(`Invalid time zone specified: ${timeZone}`); }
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
    if (extra !== undefined) throw new TypeError(`Can't set option ${extra} when ${s.dateStyle !== undefined ? 'dateStyle' : 'timeStyle'} is used`);
    if (required === 'date' && s.timeStyle !== undefined) throw new TypeError('Invalid option : timeStyle');
    if (required === 'time' && s.dateStyle !== undefined) throw new TypeError('Invalid option : dateStyle');
  } else {
    const wanted = [...(required === 'time' ? [] : DATE), ...(required === 'date' ? [] : TIME)];
    if (wanted.every((k) => f[k] === undefined)) {
      if (defaults !== 'time') f.year = f.month = f.day = 'numeric';
      if (defaults !== 'date') f.hour = f.minute = f.second = 'numeric';
    }
  }
  const { h12 } = s.data.dates;
  s.hourCycle = hour12 === undefined ? r.hc ?? (h12 ? 'h12' : 'h23') : hour12 ? 'h12' : 'h23';
  choosePattern(s);
  if (!f.hour) s.hourCycle = undefined;
  return s;
}

// ---- formatting

/** The fields of a time in a zone. */
function fieldsAt(s, time) {
  const offset = offsetAt(s.timeZone, time), d = new Date(time + offset * 1000), year = d.getUTCFullYear();
  return { time, offset, era: year > 0 ? 1 : 0, year: year > 0 || s.calendar === 'iso8601' ? year : 1 - year, month: d.getUTCMonth(), day: d.getUTCDate(), weekday: d.getUTCDay(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), ms: d.getUTCMilliseconds() };
}
const two = (n) => `${n}`.padStart(2, '0');
function offsetName(s, offset, long) {
  const [zero, behind, ahead, separator] = s.data.zones.gmt;
  if (offset === 0 && !long) return native(zero, s.digits);
  const abs = Math.abs(offset), h = Math.floor(abs / 3600), m = Math.floor(abs / 60) % 60, sec = abs % 60;
  const text = `${long ? two(h) : h}${long || m || sec ? separator + two(m) : ''}${sec ? separator + two(sec) : ''}`;
  return native((offset < 0 ? behind : ahead).replace('{0}', text), s.digits);
}
function zoneName(s, at, kind = s.fields.timeZoneName) {
  const long = kind.startsWith('long');
  if (!kind.endsWith('Offset')) {
    const names = s.data.zones.table[groupOf(s.timeZone)];
    if (names !== undefined) {
      const found = kind.endsWith('Generic') ? names[long ? 2 : 3] : (names[long ? 0 : 1] || [])[isSummer(s.timeZone, at.time) ? 1 : 0];
      if (found) return found;
    }
  }
  return offsetName(s, at.offset, long);
}
const nameWidths = { 3: 'short', 4: 'long', 5: 'narrow' };
function fieldValue(s, t, at) {
  const { names } = s.data, { letter, count } = t, number = (n) => native(count === 1 ? `${n}` : `${n}`.padStart(count, '0'), s.digits);
  switch (letter) {
    case 'y': return ['year', count === 2 ? number(at.year % 100) : number(at.year)];
    case 'M': case 'L': case 'N': return ['month', count < 3 ? number(at.month + 1) : (names.months[nameWidths[count]]['MLN'.indexOf(letter)] ?? names.months[nameWidths[count]][0])[at.month]];
    case 'd': return ['day', number(at.day)];
    case 'E': case 'c': case 'e': return ['weekday', (names.days[nameWidths[count]]['Ece'.indexOf(letter)] ?? names.days[nameWidths[count]][0])[at.weekday]];
    case 'G': return ['era', names.eras[nameWidths[count]][at.era]];
    case 'h': return ['hour', number(at.hour % 12 || 12)];
    case 'K': return ['hour', number(at.hour % 12)];
    case 'H': return ['hour', number(at.hour)];
    case 'k': return ['hour', number(at.hour || 24)];
    case 'm': return ['minute', number(at.minute)];
    case 's': return ['second', number(at.second)];
    case 'S': return ['fractionalSecond', native(`${at.ms}`.padStart(3, '0').slice(0, count), s.digits)];
    case 'a': return ['dayPeriod', names.ampm[at.hour < 12 ? 0 : 1]];
    case 'B': { const [list, hours] = names.periods[nameWidths[count]], past = at.hour % 12 === 0 && ((s.fields.minute && at.minute) || (s.fields.second && at.second)); return ['dayPeriod', list[parseInt(hours[past ? 24 + at.hour / 12 : at.hour], 36)]]; }
    case 'z': return ['timeZoneName', zoneName(s, at)];
    case 'v': return ['timeZoneName', zoneName(s, at, s.fields.timeZoneName.replace('long', 'short'))];
    default: return ['unknown', ''];
  }
}
/** Fills a pattern in; where it holds a range, the end's fields come from `end`. */
function fillIn(s, tokens, start, end) {
  const out = [];
  for (const t of tokens) {
    const [type, value] = t.letter === undefined ? ['literal', t.text] : fieldValue(s, t, t.source === 'endRange' ? end : start);
    if (value === '') continue;
    const last = out.at(-1), source = end === undefined ? undefined : t.source;
    if (type === 'literal' && last?.type === 'literal' && last.source === source) last.value += value;
    else out.push(source === undefined ? { type, value } : { type, value, source });
  }
  return out;
}
function timeValue(value) {
  const t = value === undefined ? Date.now() : Number(value);
  if (!(Math.abs(t) <= 8.64e15)) throw new RangeError('Invalid time value');
  return Math.trunc(t) + 0;
}
const formatParts = (s, value) => fillIn(s, s.tokens, fieldsAt(s, timeValue(value)));

const again = (tokens, source) => tokens.map((t) => ({ ...t, source }));
function rangeParts(s, x, y) {
  if (x === undefined || y === undefined) throw new TypeError('startDate or endDate cannot be undefined');
  const a = fieldsAt(s, timeValue(x)), b = fieldsAt(s, timeValue(y)), { fields: f, data: { dates } } = s, single = () => fillIn(s, s.tokens, a, a);
  const hasDate = s.datePattern !== undefined, time = s.timePattern && !s.timeStyle && f.minute ? timePattern(s, { ...f, minute: 'numeric' }) : s.timePattern;
  const diff = a.era !== b.era || a.year !== b.year ? 0 : a.month !== b.month ? 1 : a.day !== b.day ? 2 : -1;
  const both = (tokens) => fillIn(s, [...again(tokens, 'startRange'), { text: dates.range, source: 'shared' }, ...again(tokens, 'endRange')], a, b);
  if (diff !== -1) {
    if (time !== undefined) {
      if (hasDate) {
        // the fields that tell the days apart are added
        const all = { ...f };
        for (const k of ['year', 'month', 'day'].slice(diff)) all[k] ??= 'numeric';
        const same = s.dateStyle || Object.keys(all).length === Object.keys(f).length;
        return both(adjust(tokensOf(same ? glue(s.glue, s.datePattern, time) : glue(glueFor(s, all), dates.components[indexOfDate(all)], time)), s, true));
      }
      return both(adjust(tokensOf(glue(dates.partGlue[3], dates.components[11], time)), s, true)); // times of different days need the days
    }
    const known = dates.ranges.dates[indexOfDate(f, false) - (f.weekday ? 8 : 0)][diff];
    return known === 0 ? single() : fillIn(s, adjust(tokensOf(f.era ? `${known} G` : known), s, true), a, b);
  }
  const twelve = s.hourCycle === 'h11' || s.hourCycle === 'h12';
  const level = (a.hour < 12) !== (b.hour < 12) ? 0 : a.hour !== b.hour ? 1 : a.minute !== b.minute ? 2 : a.second !== b.second ? 3 : a.ms !== b.ms ? 4 : 5;
  if (time === undefined || level === 5 || !(f.hour || f.minute || f.second || f.fractionalSecondDigits)) return single();
  const second = f.second || f.fractionalSecondDigits;
  if ((level === 4 && !f.fractionalSecondDigits) || (level === 3 && !second) || (level === 2 && !f.minute && !second)) return single();
  let range;
  if (f.hour && !second && level < 3) {
    const known = dates.ranges.times[(twelve ? 0 : 2) + (f.minute ? 1 : 0)][level];
    if (known === 0) return single();
    range = f.timeZoneName ? `${known} v` : known;
  } else range = `{${time}}${dates.range}{${time}}`;
  return fillIn(s, adjust(tokensOf(glue(dates.rangeGlue, s.datePattern, range)), s, true), a, b);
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
/** The options that would give the same pattern. */
function resolved(s) {
  const out = { __proto__: null }, f = s.fields, wide = (n) => (n === 2 ? '2-digit' : 'numeric');
  for (const { letter: l, count: n } of s.tokens) {
    if (l === undefined) continue;
    if (l === 'y') out.year = wide(n); else if ('MLN'.includes(l)) out.month = n < 3 ? wide(n) : nameWidths[n]; else if (l === 'd') out.day = wide(n); else if ('Ece'.includes(l)) out.weekday = nameWidths[n]; else if (l === 'G') out.era = f.era ?? 'short';
    else if (l === 'B') out.dayPeriod = f.dayPeriod; else if ('hHkK'.includes(l)) out.hour = wide(n); else if (l === 'm') out.minute = wide(n); else if (l === 's') out.second = wide(n); else if (l === 'S') out.fractionalSecondDigits = n; else if (l === 'z') out.timeZoneName = f.timeZoneName;
  }
  return out;
}
define(DateTimeFormat.prototype, {
  resolvedOptions() {
    const s = own(this, 'resolvedOptions'), styled = s.dateStyle || s.timeStyle;
    const all = { __proto__: null, ...(styled ? undefined : resolved(s)), locale: s.locale, calendar: s.calendar, numberingSystem: s.numberingSystem, timeZone: s.timeZone, hourCycle: s.hourCycle, hour12: s.hourCycle && (s.hourCycle === 'h11' || s.hourCycle === 'h12'), dateStyle: s.dateStyle, timeStyle: s.timeStyle };
    return copy(all, ['locale', 'calendar', 'numberingSystem', 'timeZone', 'hourCycle', 'hour12', ...order, 'dateStyle', 'timeStyle']);
  },
  formatToParts(date) { return formatParts(own(this, 'formatToParts'), date); },
  get format() { const s = own(this, 'format'); return (s.bound ??= Object.defineProperty((date) => join(formatParts(s, date)), 'name', { value: '' })); },
  formatRange(startDate, endDate) { return join(rangeParts(own(this, 'formatRange'), startDate, endDate)); },
  formatRangeToParts(startDate, endDate) { return rangeParts(own(this, 'formatRangeToParts'), startDate, endDate); },
  [Symbol.toStringTag]: 'Intl.DateTimeFormat',
});
define(DateTimeFormat, { supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf(locales, options); } });

const cached = new Map();
/** Date.prototype.toLocaleString and its relatives. */
function dateToLocale(time, locales, options, required, defaults) {
  if (options === undefined && (locales === undefined || typeof locales === 'string')) {
    const zone = defaultZone(), key = `${locales}|${defaults}|${zone}`;
    let s = cached.get(key);
    if (s === undefined) { if (cached.size > 50) cached.clear(); cached.set(key, s = setUp(locales, options, required, defaults, zone)); }
    return Number.isNaN(time) ? 'Invalid Date' : join(formatParts(s, time));
  }
  const s = setUp(locales, options, required, defaults);
  return Number.isNaN(time) ? 'Invalid Date' : join(formatParts(s, time));
}
/** The long name of the local zone, as Date.prototype.toString has it. */
function zoneNameAt(time) {
  const s = setUp(undefined, { timeZoneName: 'long' }, 'any', 'all');
  return zoneName(s, { time, offset: offsetAt(s.timeZone, time) }, 'long');
}
module.exports = { DateTimeFormat, dateToLocale, zoneNameAt };
