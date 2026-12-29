'use strict';
// Calendars other than the Gregorian one, for Intl.DateTimeFormat: which there are, the fields of a day in them as ICU
// has them, and the names and patterns of a locale for them. The arithmetic is Temporal's (src/temporal_calendar.blood).

/** The calendars, each with the one whose names and patterns it has. */
const calendars = {
  __proto__: null, buddhist: 'buddhist', chinese: 'chinese', coptic: 'coptic', dangi: 'dangi', ethioaa: 'ethioaa', ethiopic: 'ethiopic', gregory: 'gregory', hebrew: 'hebrew', indian: 'indian',
  islamic: 'islamic-umalqura', 'islamic-civil': 'islamic-umalqura', 'islamic-rgsa': 'islamic-umalqura', 'islamic-tbla': 'islamic-umalqura', 'islamic-umalqura': 'islamic-umalqura', iso8601: 'iso8601', japanese: 'japanese', persian: 'persian', roc: 'roc',
};
const isCalendar = (name) => name in calendars;
/** The calendar of a locale that does not name one. */
const calendarOf = (locale) => (/^(?:(?:fa|mzn|ckb-IR|lrc-IR|uz-Arab|uz-AF)(?:-|$)|(?:ps|lrc)$)/.test(locale) ? 'persian' : /^(?:th|shn-TH)(?:-|$)/.test(locale) ? 'buddhist' : 'gregory');
/** The calendars in use in a region, the most common first. */
const islamic = 'islamic islamic-civil islamic-tbla', byRegion = {
  __proto__: null, 'AE BH KW QA': `gregory islamic-umalqura ${islamic}`, 'AF IR': `persian gregory ${islamic}`, 'AL AZ MV TJ TM TR UZ XK': 'gregory islamic-civil islamic-tbla',
  'BD DJ DZ EH ER ID IQ JO KM LB LY MA MR MY NE OM PK PS SD SY TD TN YE': `gregory ${islamic}`, 'CN CX HK MO SG': 'gregory chinese', EG: `gregory coptic ${islamic}`, ET: 'gregory ethiopic', IL: `gregory hebrew ${islamic}`,
  IN: 'gregory indian', JP: 'gregory japanese', KR: 'gregory dangi', SA: 'gregory islamic-umalqura islamic islamic-rgsa', TH: 'buddhist gregory', TW: 'gregory roc chinese',
};
function calendarsOfRegion(region) {
  for (const regions of Object.keys(byRegion)) if (regions.split(' ').includes(region)) return byRegion[regions].split(' ');
  return ['gregory'];
}

// ---- the fields of a day, by its number since 1970

const DAY = 864e5, CYCLE = 146097; // the days of 400 years
/** The date in the Gregorian calendar, without the limits of Date. */
function gregorian(day) {
  const cycles = Math.abs(day) <= 1e8 ? 0 : Math.trunc(day / CYCLE), d = new Date((day - cycles * CYCLE) * DAY);
  return [d.getUTCFullYear() + cycles * 400, d.getUTCMonth(), d.getUTCDate()];
}
/** The date as ICU has it for calendars that count the years only in their own way: Julian until 1582-10-04. */
function civil(day) {
  if (day >= -141427) return gregorian(day);
  const z = day + 719470, y = Math.floor((4 * z + 3) / 1461), inYear = z - Math.floor((1461 * y) / 4), m = Math.floor((5 * inYear + 2) / 153);
  return [m < 10 ? y : y + 1, (m + 2) % 12, inYear - Math.floor((153 * m + 2) / 5) + 1];
}
const modern = [-37004, -20974, -15716, 6947, 18017]; // the first days of Meiji, Taisho, Showa, Heisei and Reiwa
const modernYears = [1868, 1912, 1926, 1989, 2019];
/** The era and its year of a day in Japan; the older eras come after the five modern ones. */
function japanese(day, year) {
  let i = modern.length - 1;
  while (i >= 0 && day < modern[i]) i--;
  if (i >= 0) return [i, year - modernYears[i] + 1];
  const { starts } = unpackedBase('en').japanese;
  i = starts.length - 1;
  while (i > 0 && day < starts[i]) i--;
  return [5 + i, year - (i === 0 ? 645 : civil(starts[i])[0]) + 1];
}
/**
 * { era, year, month, number, leap, day, related }: `month` is the place of its name, `number` what is written for it,
 * `related` the year that tells years apart.
 */
function fieldsOf(calendar, day) {
  switch (calendar) {
    case 'gregory': case 'iso8601': {
      const [y, month, d] = gregorian(day), before = y <= 0 && calendar === 'gregory';
      return { __proto__: null, era: before ? 0 : 1, year: before ? 1 - y : y, month, number: month + 1, leap: false, day: d, related: y };
    }
    case 'buddhist': case 'roc': case 'japanese': {
      const [y, month, d] = civil(day), [era, year] = calendar === 'buddhist' ? [0, y + 543] : calendar === 'roc' ? (y > 1911 ? [1, y - 1911] : [0, 1912 - y]) : japanese(day, y);
      return { __proto__: null, era, year, month, number: month + 1, leap: false, day: d, related: y };
    }
    default:
  }
  const [y, m, d, code] = sys.temporal(6, calendar === 'islamic' || calendar === 'islamic-rgsa' ? 'islamic-tbla' : calendar, day);
  const out = { __proto__: null, era: 0, year: y, month: m - 1, number: m, leap: false, day: d, related: y };
  switch (calendar) {
    case 'chinese': case 'dangi': out.number = code >> 1; out.month = out.number - 1; out.leap = (code & 1) === 1; out.year = ((((y - 4) % 60) + 60) % 60) + 1; break;
    case 'hebrew': { // the names: Tishri … Shevat, Adar I, Adar, Nisan … Elul, Adar II
      const n = code >> 1;
      out.month = (code & 1) === 1 ? 5 : n < 6 ? n - 1 : n === 6 && m === 7 ? 13 : n;
      break;
    }
    case 'coptic': if (y > 0) out.era = 1; else out.year = 1 - y; break;
    case 'ethiopic': if (y > 0) out.era = 1; else out.year = y + 5500; break;
    default:
  }
  return out;
}

// ---- numbers in the digits of a script of its own

const units = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'], tens = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'], hundreds = ['', 'ק', 'ר', 'ש', 'ת', 'תק', 'תר', 'תש', 'תת', 'תתק'];
function hebrewNumber(n) {
  if (n > 5000 && n < 6000) n -= 5000; // the millennium goes without saying
  if (n <= 0 || n >= 10000) return `${n}`;
  const rest = n % 1000, low = rest % 100, text = hundreds[Math.floor(rest / 100)] + (low === 15 ? 'טו' : low === 16 ? 'טז' : tens[Math.floor(low / 10)] + units[low % 10]);
  return `${n >= 1000 ? `${units[Math.floor(n / 1000)]}׳` : ''}${text.length === 1 ? `${text}׳` : text.length > 1 ? `${text.slice(0, -1)}״${text.at(-1)}` : ''}`;
}
const han = [...'〇一二三四五六七八九'];
/** The number `n` of a year or a day as the locale's long dates have it. */
function ownNumber(system, n) {
  switch (system) {
    case 'hebr': return hebrewNumber(n);
    case 'jpanyear': return n === 1 ? '元' : `${n}`;
    case 'hanidays': return n === 10 ? '初十' : n === 20 ? '二十' : n === 30 ? '三十' : n < 10 ? `初${han[n]}` : `${n < 20 ? '十' : '廿'}${han[n % 10]}`;
    case 'hanidec': return [...`${n}`].map((c) => han[c] ?? c).join('');
    default: return `${n}`;
  }
}

// ---- names and patterns

const bases = new Map();
const files = (language) => require('internal/builtins')(`internal/intl/calendars/${language}`);
/** The calendars' data of a language. */
function unpackedBase(language) {
  let base = bases.get(language);
  if (base === undefined) bases.set(language, base = require('internal/intl/locale').unpack(files(language)[0]));
  return base;
}
function dataOf(locale) {
  let data = bases.get(locale);
  if (data !== undefined) return data;
  const language = locale.split('-')[0], change = files(language)[1][locale];
  if (locale === language) return unpackedBase(language);
  if (!change) data = unpackedBase(language);
  else if (change[0] === '=') data = dataOf(change.slice(1));
  else { const { unpack, merge } = require('internal/intl/locale'); data = merge(unpackedBase(language), unpack(change)); }
  bases.set(locale, data);
  return data;
}
/** ISO 8601 is written alike in all languages, except for the names. */
const dash = '\u2009–\u2009';
function isoDates({ dates, names, display }) {
  const { long: words } = display.fields, one = (from, to, end = 0) => [from, to, end].map((p) => (p === 0 ? 0 : p.includes('{') ? p : `{${p}}${dash}{${p}}`));
  const plain = ['', 'd', 'L', 'MM-dd', 'LLL', 'MMM d', 'LLLL', 'MMMM d', 'y', `y ('${words.day}': d)`, 'y-MM', 'y-MM-dd', 'y MMM', 'y MMM d', 'y MMMM', 'y MMMM d'];
  const named = plain.map((p, i) => (i === 0 ? 'ccc' : i === 9 ? 'y d, EEE' : i % 2 === 1 ? `${p}, EEE` : `${p} ccc`));
  const ranges = [
    0, one('y-MM-dd', 'MM-dd', '{d}–{d}'), one('L', 'L'), one('y-MM-dd', 'MM-dd', 'MM-dd'), one('LLL', 'LLL'), one('y MMM d', 'MMM d', 'MMM {d}–{d}'), one('LLLL', 'LLLL'), one('y MMMM d', 'MMMM d', 'MMMM {d}–{d}'),
    ['{y}–{y}', 0, 0], one(plain[9], plain[9], plain[9]), one('y-MM', 'y-MM'), one('y-MM-dd', 'y-MM-dd', 'y-MM-dd'), one('y MMM', 'y MMM'), one('y MMM d', `y {MMM d}${dash}{MMM d}`, 'y MMM {d}–{d}'), one('y MMMM', 'y MMMM'), one('y MMMM d', `y {MMMM d}${dash}{MMMM d}`, 'y MMMM {d}–{d}'),
    ...named.map((p, i) => {
      if (i % 2 === 0 || i === 1 || i === 9 || i === 11) return one(p, p, p);
      return i < 8 ? one(i === 3 ? 'y-MM-dd, EEE' : `y ${p}`, p, p) : one(p, `${p.replace('y ', 'y {')}}${dash}{${p.slice(2)}}`, `${p.replace('y ', 'y {')}}${dash}{${p.slice(2)}}`);
    }),
  ];
  const withEra = plain.map((p, i) => (i < 8 ? p : `G ${p}`)), namedEra = named.map((p, i) => (i < 8 ? p : `G ${p}`)), eras = { long: ['', ''], short: ['', ''], narrow: ['', ''] };
  withEra[0] = 'G'; namedEra[0] = 'G ccc'; named[6] = `ccc ('${words.month}': LLLL)`;
  const clock = (h, end) => [h, `${h}:mm`, `${h}:mm:ss`].map((p) => p + end), styled = (h, end) => [`${h}:mm:ss${end} z`, `${h}:mm:ss${end} z`, `${h}:mm:ss${end}`, `${h}:mm${end}`], [h, hm, hms] = clock('h', ' a'), [H, Hm, Hms] = clock('HH', '');
  // where names of months are numbers with a word after them, the word is part of the patterns
  let { months } = names;
  const after = /^[ML]+([^\s'\dA-Za-z]+)$/.exec(dates.components[6])?.[1];
  if (after !== undefined && months.long[0][0] === '1') { const list = [months.long[0].map((m) => `${m}${after}`)]; months = { long: list, short: list, narrow: list }; }
  return {
    dates: {
      ...dates, components: [...plain, ...withEra.slice(8), ...named, ...namedEra.slice(8)], dateStyles: ['y MMMM d, EEEE', 'y MMMM d', 'y MMM d', 'y-MM-dd'], range: dash, ranges: { dates: ranges, times: dates.ranges.times },
      times: [h, hm, hms, H, Hm, Hms, ...clock('h', ' B'), 'mm:ss'], zoned: [[h, hm, hms, H, Hm, Hms].map((p) => `${p} z`)], zonedBy: '0'.repeat(12), numericTimes: [hm, hms, Hm, Hms], timeStyles: [styled('hh', ' a'), styled('HH', '')],
    },
    names: { ...names, months, eras },
  };
}
const views = new Map();
/** The data of a locale with the names and patterns of a calendar. */
function viewOf(data, locale, calendar) {
  if (calendar === 'gregory') return data;
  const like = calendars[calendar], key = `${locale} ${like}`;
  let view = views.get(key);
  if (view === undefined) {
    if (like === 'iso8601') view = { ...data, ...isoDates(data) };
    else {
      const { months, eras, older, leap, years, numerals, starts, ranges, ...patterns } = dataOf(locale)[like];
      const all = like === 'japanese' ? Object.fromEntries(['long', 'short', 'narrow'].map((w) => [w, [...eras[w], ...(older ?? unpackedBase('en').japanese.older).split('|')]])) : eras;
      view = { ...data, dates: { ...data.dates, ...patterns, ranges: { dates: ranges, times: data.dates.ranges.times } }, names: { ...data.names, months, eras: all, leap, years: years?.split('|') }, numerals };
    }
    views.set(key, view);
  }
  return view;
}
module.exports = { calendars, isCalendar, calendarOf, calendarsOfRegion, fieldsOf, ownNumber, viewOf };
