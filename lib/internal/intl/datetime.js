'use strict';
// Intl.DateTimeFormat: options are turned into one of CLDR's patterns, whose letters are then filled in.
const { append, adopt, kinds, slotsOf, define, getOption, numberOption, coerceOptions, canonicalizeList, resolveLocale, dataFor, supportedLocalesOf, isType, isNumberingSystem, digitsOf } = require('internal/intl/locale');
const { legacy, unwrap, allocate, join, native, copy } = require('internal/intl/number');
const { canonicalZone, titleAt, offsetAt, defaultZone } = require('internal/intl/zones');
const { isCalendar, calendarOf, fieldsOf, ownNumber, viewOf } = require('internal/intl/calendar');

const DATE = ['weekday', 'year', 'month', 'day'], TIME = ['dayPeriod', 'hour', 'minute', 'second', 'fractionalSecondDigits'];
const named = ['narrow', 'short', 'long'], numeric = ['2-digit', 'numeric'];

// ---- patterns: a list of { letter, count } and { text }

const parsed = new Map();
function tokensOf(pattern) {
  let out = parsed.get(pattern);
  if (out !== undefined) return out;
  out = [];
  let text = '', source = 'shared', started = false;
  const flush = () => { if (text !== '') { append(out, { text, source }); text = ''; } };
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
      append(out, { letter: c, count: n, source });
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
/** Gives the letters of a pattern the widths that were asked for; ranges keep numbers short, those of two whole dates (`range` is 'both') all but the days. */
function adjust(tokens, s, range = false) {
  const { fields: f, data } = s, out = [];
  for (const t of tokens) {
    let { letter, count } = t;
    switch (letter) {
      case undefined: append(out, t); continue;
      case 'y': case 'u': if (f.year === '2-digit') count = 2; else if (f.year === 'numeric') count = 1; break;
      case 'M': case 'L': case 'N': if (count >= 3) count = widths[f.month] ?? count; else if (f.month === '2-digit' && !range) count = 2; break;
      case 'd': if (f.day === '2-digit' && range !== true) count = 2; break;
      case 'E': case 'c': case 'e': count = widths[f.weekday] ?? count; break;
      case 'G': count = widths[f.era] ?? (count < 3 ? 3 : count); break;
      case 'B': count = widths[f.dayPeriod] ?? 3; break;
      case 'h': case 'H':
        letter = { h11: 'K', h12: 'h', h23: 'H', h24: 'k' }[s.hourCycle];
        if (f.hour === '2-digit' && !range) count = 2;
        break;
      case 'a': if (range && f.dayPeriod) { letter = 'B'; count = widths[f.dayPeriod]; } break;
      case 'z': count = 1; break;
      case 's':
        if (f.fractionalSecondDigits) {
          append(out, { letter, count: f.minute ? 2 : count, source: t.source }); append(out, { text: s.symbols[0], source: t.source }); append(out, { letter: 'S', count: f.fractionalSecondDigits, source: t.source });
          continue;
        }
        break;
      default:
    }
    append(out, { letter, count, source: t.source });
  }
  return out;
}
const monthKind = (month) => (month === undefined ? 0 : month === 'numeric' || month === '2-digit' ? 1 : month === 'long' ? 3 : 2);
const indexOfDate = (f, era = f.era !== undefined) => (f.weekday ? 24 : 0) + (era ? 16 : f.year ? 8 : 0) + monthKind(f.month) * 2 + (f.day ? 1 : 0);
const zoneNames = ['short', 'long', 'shortOffset', 'longOffset', 'shortGeneric', 'longGeneric'];
/** The pattern for the time of day; the zone's name is included if there is one. */
function timePattern(s, f = s.fields) {
  const { dates } = s.data, twelve = s.hourCycle === 'h11' || s.hourCycle === 'h12', second = f.second || f.fractionalSecondDigits, zone = f.timeZoneName !== undefined;
  let pattern;
  if (f.hour) {
    const k = second ? 2 : f.minute ? 1 : 0;
    if (zone && !(twelve && f.dayPeriod)) return dates.zoned[parseInt(dates.zonedBy[(f.minute === 'numeric' ? 6 : 0) + zoneNames.indexOf(f.timeZoneName) + (s.defaults === 'zoned' && !/[OG]/.test(f.timeZoneName) ? 2 : 0)], 36)][(twelve ? 0 : 3) + k];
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
/** Languages have patterns of their own for a weekday with a time, if it has what is usual. */
const isDayTime = (s, f) => f.weekday && !f.month && !f.day && !f.year && !f.era && !f.timeZoneName && f.hour && (f.minute || s.hourCycle === 'h11' || s.hourCycle === 'h12');
const glueFor = (s, f = s.fields) => { const k = monthKind(f.month); return s.data.dates.partGlue[isDayTime(s, f) ? 4 : k === 3 ? (f.weekday ? 0 : 1) : k === 2 ? 2 : 3]; };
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
    if (f.second && isDayTime(s, f)) s.datePattern = s.datePattern.replace(/[ce]/g, 'E');
  }
  s.tokens = adjust(tokensOf(glue(s.glue, s.datePattern, s.timePattern)), s);
}

function setUp(locales, options, required, defaults, zone) {
  const requested = canonicalizeList(locales, 'Intl.DateTimeFormat'), s = { __proto__: null, kind: 'DateTimeFormat', fields: { __proto__: null } }, f = s.fields;
  options = coerceOptions(options);
  getOption(options, 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
  const type = (name) => { const v = getOption(options, name, 'string'); if (v !== undefined && !isType(v)) throw new RangeError(`Invalid ${name} : ${v}`); return v; };
  const calendar = type('calendar'), nu = type('numberingSystem'), hour12 = getOption(options, 'hour12', 'boolean');
  let cycle = getOption(options, 'hourCycle', 'string', ['h11', 'h12', 'h23', 'h24']);
  if (hour12 !== undefined) cycle = undefined;
  const r = resolveLocale('DateTimeFormat', requested, { ca: calendar, nu, hc: cycle }, { ca: isCalendar, nu: isNumberingSystem, hc: (v) => hour12 === undefined && /^h(?:11|12|23|24)$/.test(v) });
  s.locale = r.locale;
  s.calendar = r.ca ?? calendarOf(r.dataLocale);
  s.data = viewOf(dataFor(r.dataLocale), r.dataLocale, s.calendar);
  s.numberingSystem = r.nu ?? s.data.numberingSystem;
  s.digits = digitsOf(s.numberingSystem);
  s.symbols = s.numberingSystem.startsWith('arab') ? ['٫'] : s.data.numbers.symbols;
  let timeZone = options.timeZone;
  if (timeZone !== undefined && zone !== undefined && defaults === 'zoned') throw new TypeError(`Invalid time zone specified: ${zone}`);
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
    s.asked = { __proto__: null, ...f };
    s.defaults = defaults;
    const wanted = [...(required === 'time' ? [] : DATE), ...(required === 'date' ? [] : TIME)];
    if (wanted.every((k) => f[k] === undefined)) {
      if (defaults !== 'time') f.year = f.month = f.day = 'numeric';
      if (defaults !== 'date') f.hour = f.minute = f.second = 'numeric';
      if (defaults === 'zoned') f.timeZoneName ??= 'short';
    }
  }
  const { h12 } = s.data.dates;
  s.hourCycle = hour12 === undefined ? r.hc ?? (h12 ? 'h12' : 'h23') : hour12 ? 'h12' : 'h23';
  s.cycle = s.hourCycle;
  choosePattern(s);
  if (!f.hour) s.hourCycle = undefined;
  return s;
}

// ---- formatting

/** The fields of a day, and of a time in it, in the calendar of a format. */
function fieldsOn(s, day, ms, time, offset) {
  const at = fieldsOf(s.calendar, day);
  at.weekday = (((day + 4) % 7) + 7) % 7;
  at.hour = Math.floor(ms / 3600000); at.minute = Math.floor(ms / 60000) % 60; at.second = Math.floor(ms / 1000) % 60; at.ms = ms % 1000;
  at.time = time; at.offset = offset;
  return at;
}
/** The fields of a time in the zone of a format. */
function fieldsAt(s, time) {
  const offset = offsetAt(s.timeZone, time), local = time + offset * 1000, day = Math.floor(local / 864e5);
  return fieldsOn(s, day, local - day * 864e5, time, offset);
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
    const names = s.data.zones.table[titleAt(s.zone, at.time)];
    if (names !== undefined) {
      // (an offset has no city that its time could be called by)
      const found = kind.endsWith('Generic') && !/^[-+]/.test(s.timeZone) ? names[long ? 2 : 3] : names[long ? 0 : 1];
      if (found) return found;
    }
  }
  return offsetName(s, at.offset, long);
}
/** The sign of a year before the first one of a calendar without an era for it. */
const minusOf = (s) => (s.numberingSystem === s.data.numberingSystem ? s.data.numbers.symbols[2] : s.numberingSystem === 'arab' ? '\u061c-' : s.numberingSystem === 'arabext' ? '\u200e-\u200e' : s.data.numbers.symbols[2]);
const nameWidths = { 3: 'short', 4: 'long', 5: 'narrow' };
function fieldValue(s, t, at) {
  const { names } = s.data, { letter, count } = t, number = (n) => (n < 0 ? minusOf(s) : '') + native(`${Math.abs(n)}`.padStart(count, '0'), s.digits);
  switch (letter) {
    case 'y': return ['year', number(count === 2 ? at.year % 100 : at.year)];
    case 'M': case 'L': case 'N': {
      const width = nameWidths[count] ?? 'numeric', name = count < 3 ? number(at.number) : (names.months[width]['MLN'.indexOf(letter)] ?? names.months[width][0])[at.month];
      return ['month', at.leap ? names.leap[width].replace('{0}', name) : name];
    }
    // of other calendars: the ISO calendar's year as ICU has it by mistake in some patterns, the year of the Gregorian one, the name of a year, and numbers in letters
    case 'u': return ['year', number(count === 2 ? at.related % 100 : at.related)];
    case 'r': return ['relatedYear', number(at.related)];
    case 'U': return ['yearName', names.years[at.year - 1]];
    case 'Y': return ['year', ownNumber(s.data.numerals, at.year)];
    case 'D': return ['day', ownNumber(s.data.numerals, at.day)];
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
function timeValue(t) {
  if (!(Math.abs(t) <= 8.64e15)) throw new RangeError('Invalid time value');
  return Math.trunc(t) + 0;
}

// ---- objects of Temporal

const T_TIME = 1, T_ZONED = 3, T_DURATION = 4, T_INSTANT = 5, T_YEAR_MONTH = 6, T_MONTH_DAY = 7;
/** The fields each class has, those that are there if none of them is asked for, and those that only go with them. */
const day = ['year', 'month', 'day'], time = ['hour', 'minute', 'second'], classes = [
  [DATE, day, ['era']], [TIME, time, []], [[...DATE, ...TIME], [...day, ...time], ['era']], undefined, undefined, [[...DATE, ...TIME], [...day, ...time], ['era', 'timeZoneName']],
  [['year', 'month'], ['year', 'month'], ['era']], [['month', 'day'], ['month', 'day'], []],
];
/** The format for objects of a class, made from the options of `s`; null if they leave nothing to show. */
function formatFor(s, kind) {
  const [required, defaults, more] = classes[kind], out = { __proto__: null, ...s, fields: { __proto__: null }, hourCycle: s.cycle }, f = out.fields;
  if (s.asked === undefined) {
    if (kind === T_INSTANT) return s;
    // plain objects have no zone for the longer styles of times to name
    const timeStyle = required.includes('hour') && s.timeStyle ? (s.timeStyle === 'short' ? 'short' : 'medium') : undefined, dateStyle = required.includes('month') ? s.dateStyle : undefined;
    if (!timeStyle && !dateStyle) return null;
    if (kind === T_YEAR_MONTH || kind === T_MONTH_DAY) {
      const whole = { __proto__: null, ...s, fields: { __proto__: null }, dateStyle, timeStyle: undefined };
      choosePattern(whole);
      for (const k of required) f[k] = whole.fields[k];
      out.dateStyle = out.timeStyle = undefined;
    } else { out.dateStyle = dateStyle; out.timeStyle = timeStyle; }
  } else {
    for (const k of [...required, ...more]) if (s.asked[k] !== undefined) f[k] = s.asked[k];
    if (required.every((k) => f[k] === undefined)) {
      if ([...DATE, ...TIME].some((k) => s.asked[k] !== undefined)) return null;
      for (const k of defaults) f[k] = 'numeric';
    }
  }
  choosePattern(out);
  return out;
}
/** What a format is to show: for objects of Temporal their parts, for all else a time. */
function valueOf(value) {
  if (value !== null && typeof value === 'object') { const parts = sys.temporal(0, value); if (parts !== undefined && parts[0] !== T_DURATION) return { object: value, parts }; }
  return value === undefined ? Date.now() : Number(value);
}
/** The format that shows a value, and the value's fields. */
function resolve(s, value) {
  if (typeof value === 'number') return [s, fieldsAt(s, timeValue(value))];
  const [kind, calendar, , localDay, ms, time] = value.parts, unusable = () => new TypeError(`Invalid argument for Temporal ${Object.prototype.toString.call(value.object)}`);
  if (kind === T_ZONED) throw unusable();
  if (kind !== T_INSTANT && kind !== T_TIME && calendar !== s.calendar && (calendar !== 'iso8601' || kind === T_YEAR_MONTH || kind === T_MONTH_DAY)) throw new RangeError('Mismatched calendars.');
  const format = (s.formats ??= [])[kind] ??= formatFor(s, kind) ?? 0;
  if (format === 0) throw unusable();
  return [format, kind === T_INSTANT ? fieldsAt(s, time) : fieldsOn(s, localDay, ms, 0, 0)];
}
function formatParts(s, value) {
  const [format, at] = resolve(s, valueOf(value));
  return fillIn(format, format.tokens, at);
}
/** toLocaleString() of the classes of Temporal. */
function temporalToLocale(object, locales, options) {
  const parts = sys.temporal(0, object), kind = parts === undefined ? T_DURATION : parts[0];
  if (kind === T_DURATION) return new (require('internal/intl/others').DurationFormat)(locales, options).format(object);
  if (kind !== T_ZONED) return join(formatParts(setUp(locales, options, ...(kind === T_TIME ? ['time', 'time'] : kind === 2 || kind === T_INSTANT ? ['any', 'all'] : ['date', 'date'])), object));
  const [, calendar, zone, , , epoch] = parts, s = setUp(locales, options, 'any', 'zoned', zone);
  if (calendar !== 'iso8601' && calendar !== s.calendar) throw new RangeError('Mismatched calendars.');
  return join(formatParts(s, epoch));
}

const again = (tokens, source) => tokens.map((t) => ({ ...t, source }));
function rangeParts(given, x, y) {
  if (x === undefined || y === undefined) throw new TypeError('startDate or endDate cannot be undefined');
  x = valueOf(x); y = valueOf(y);
  if (typeof x !== typeof y || (typeof x === 'object' && x.parts[0] !== y.parts[0])) throw new TypeError(`Invalid argument for Temporal ${typeof x === 'object' ? Object.prototype.toString.call(x.object) : x}`);
  if (typeof x === 'object' && x.parts[1] !== y.parts[1]) throw new RangeError('Mismatched calendars.');
  const [s, a] = resolve(given, x), [, b] = resolve(given, y), { fields: f, data: { dates } } = s, single = () => fillIn(s, s.tokens, a, a);
  const hasDate = s.datePattern !== undefined, time = s.timePattern && !s.timeStyle && f.minute ? timePattern(s, { ...f, minute: 'numeric' }) : s.timePattern?.replace('hh', 'h');
  const eras = a.era !== b.era, diff = eras || a.year !== b.year || a.related !== b.related ? 0 : a.month !== b.month || a.leap !== b.leap ? 1 : a.day !== b.day ? 2 : -1;
  const both = (tokens) => fillIn(s, [...again(tokens, 'startRange'), { text: dates.range, source: 'shared' }, ...again(tokens, 'endRange')], a, b);
  if (diff !== -1) {
    if (time !== undefined) {
      if (hasDate) {
        // the fields that tell the days apart are added
        const all = { ...f };
        for (const k of ['year', 'month', 'day'].slice(diff)) all[k] ??= 'numeric';
        const same = s.dateStyle || Object.keys(all).length === Object.keys(f).length;
        return both(adjust(tokensOf(same ? glue(s.glue, s.datePattern, time) : glue(glueFor(s, all), dates.components[indexOfDate(all)], time)), s, 'both'));
      }
      return both(adjust(tokensOf(glue(dates.partGlue[3], dates.components[11], time)), s, 'both')); // times of different days need the days
    }
    const known = dates.ranges.dates[indexOfDate(f, false) - (f.weekday ? 8 : 0)]?.[diff];
    if (s.dateStyle && s.data.names.years !== undefined) return both(s.tokens.map((t) => (t.letter === 'D' ? { ...t, letter: 'd', count: 1 } : t)));
    if (known === 0) return single();
    // patterns made for want of better ones are two whole dates
    const plain = s.dateStyle ? undefined : dates.components[indexOfDate(f, false)];
    if (known === undefined || known.replace(/[{}]/g, '') === plain + dates.range + plain || (eras && s.calendar !== 'gregory' && known.includes('G'))) return both(s.tokens);
    return fillIn(s, adjust(tokensOf(f.era && !known.includes('G') ? (s.calendar === 'iso8601' ? `G ${known}` : `${known} G`) : known), s, true), a, b);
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
  const shown = hasDate && f.timeZoneName === 'long' ? { ...s, fields: { ...f, timeZoneName: 'short' } } : s;
  return fillIn(shown, adjust(tokensOf(glue(dates.rangeGlue, s.datePattern, range)), s, true), a, b);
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
    if (l === 'y' || l === 'u') out.year = wide(n); else if (l === 'Y') out.year = f.year; else if ('MLN'.includes(l)) out.month = n < 3 ? wide(n) : nameWidths[n]; else if (l === 'd') out.day = wide(n); else if ('Ece'.includes(l)) out.weekday = nameWidths[n]; else if (l === 'G') out.era = f.era ?? (n === 5 || s.calendar === 'gregory' ? nameWidths[n] : undefined);
    else if (l === 'B') out.dayPeriod = f.dayPeriod; else if ('hHkK'.includes(l)) out.hour = wide(n); else if (l === 'm') out.minute = wide(n); else if (l === 's') out.second = wide(n); else if (l === 'S') out.fractionalSecondDigits = n; else if (l === 'z') out.timeZoneName = f.timeZoneName;
  }
  return out;
}
define(DateTimeFormat.prototype, {
  resolvedOptions() {
    const s = own(this, 'resolvedOptions'), styled = s.dateStyle || s.timeStyle;
    const all = { __proto__: null, ...(styled ? undefined : resolved(s)), locale: s.locale, calendar: s.calendar, numberingSystem: s.numberingSystem, timeZone: s.timeZone || undefined, hourCycle: s.hourCycle, hour12: s.hourCycle && (s.hourCycle === 'h11' || s.hourCycle === 'h12'), dateStyle: s.dateStyle, timeStyle: s.timeStyle };
    return copy(all, ['locale', 'calendar', 'numberingSystem', 'timeZone', 'hourCycle', 'hour12', ...order, 'dateStyle', 'timeStyle']);
  },
  formatToParts(date) { return formatParts(slotsOf(this, 'DateTimeFormat', 'formatToParts'), date); },
  get format() { const s = own(this, 'get format'); return (s.bound ??= Object.defineProperty((date) => join(formatParts(s, date)), 'name', { value: '' })); },
  formatRange(startDate, endDate) { return join(rangeParts(slotsOf(this, 'DateTimeFormat', 'formatRange'), startDate, endDate)); },
  formatRangeToParts(startDate, endDate) { return rangeParts(slotsOf(this, 'DateTimeFormat', 'formatRangeToParts'), startDate, endDate); },
  [Symbol.toStringTag]: 'Intl.DateTimeFormat',
});
define(DateTimeFormat, { supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf('DateTimeFormat', locales, options); } });

const cached = new Map();
/** Date.prototype.toLocaleString and its relatives. */
function dateToLocale(time, locales, options, required, defaults) {
  if (Number.isNaN(time)) return 'Invalid Date';
  if (options === undefined && (locales === undefined || typeof locales === 'string')) {
    const key = `${locales}|${defaults}|${defaultZone()}`;
    let s = cached.get(key);
    if (s === undefined) { if (cached.size > 50) cached.clear(); cached.set(key, s = setUp(locales, options, required, defaults)); }
    return join(formatParts(s, time));
  }
  const s = setUp(locales, options, required, defaults);
  return join(formatParts(s, time));
}
/** The long name of the local zone in Date.prototype.toString: number `title`, or its offset. */
function zoneNameOf(title, offset) {
  const s = setUp(undefined, undefined, 'any', 'all');
  return s.data.zones.table[title]?.[0] || offsetName(s, offset, true);
}
module.exports = { DateTimeFormat, dateToLocale, temporalToLocale, zoneNameOf };
