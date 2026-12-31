'use strict';
// Calendars other than the Gregorian one, for Intl.DateTimeFormat: which there are, the fields of a day in them as ICU
// has them. The arithmetic is Temporal's (src/temporal_calendar.blood).

/** The calendars, each with ICU's name for it. */
const calendars = {
  __proto__: null, buddhist: 'buddhist', chinese: 'chinese', coptic: 'coptic', dangi: 'dangi', ethioaa: 'ethiopic-amete-alem', ethiopic: 'ethiopic', gregory: 'gregorian', hebrew: 'hebrew', indian: 'indian',
  islamic: 'islamic', 'islamic-civil': 'islamic-civil', 'islamic-rgsa': 'islamic-rgsa', 'islamic-tbla': 'islamic-tbla', 'islamic-umalqura': 'islamic-umalqura', iso8601: 'iso8601', japanese: 'japanese', persian: 'persian', roc: 'roc',
};
const isCalendar = (name) => name in calendars;
/** The calendar of a locale that does not name one. */
const calendarOf = (locale) => (/^(?:(?:fa|mzn|ckb-IR|lrc-IR|uz-Arab|uz-AF)(?:-|$)|(?:ps|ps-AF|lrc)$)/.test(locale) ? 'persian' : /^(?:th|shn-TH)(?:-|$)/.test(locale) ? 'buddhist' : 'gregory');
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

/** The date in the Gregorian calendar, without the limits of Date (and in less time). */
function gregorian(day) {
  // (years that begin in March, in cycles of 400)
  const z = day + 719468, cycle = Math.floor(z / 146097), n = z - cycle * 146097;
  const y = Math.floor((n - Math.floor(n / 1460) + Math.floor(n / 36524) - Math.floor(n / 146096)) / 365), inYear = n - (365 * y + Math.floor(y / 4) - Math.floor(y / 100)), m = Math.floor((5 * inYear + 2) / 153);
  return [y + cycle * 400 + (m < 10 ? 0 : 1), (m + 2) % 12, inYear - Math.floor((153 * m + 2) / 5) + 1];
}
/** The date as ICU has it for calendars that count the years only in their own way: Julian until 1582-10-04. */
function civil(day) {
  if (day >= -141427) return gregorian(day);
  const z = day + 719470, y = Math.floor((4 * z + 3) / 1461), inYear = z - Math.floor((1461 * y) / 4), m = Math.floor((5 * inYear + 2) / 153);
  return [m < 10 ? y : y + 1, (m + 2) % 12, inYear - Math.floor((153 * m + 2) / 5) + 1];
}
const modern = [-37004, -20974, -15716, 6947, 18017]; // the first days of Meiji, Taisho, Showa, Heisei and Reiwa
const modernYears = [1868, 1912, 1926, 1989, 2019];
/** The era and its year of a day in Japan. */
function japanese(day, year) {
  let i = modern.length - 1;
  while (i >= 0 && day < modern[i]) i--;
  const { eraStarts: starts } = require('internal/intl/patterns');
  if (i >= 0) return [starts.length + i, year - modernYears[i] + 1];
  i = starts.length - 1;
  while (i > 0 && day < starts[i]) i--;
  return [i, year - (i === 0 ? 645 : civil(starts[i])[0]) + 1];
}
/**
 * { era, year, month, number, leap, day, related }: `month` is the place of its name, `number` what is written for it,
 * `related` the year that tells years apart.
 */
function fieldsOf(calendar, day) {
  switch (calendar) {
    case 'gregory': case 'iso8601': {
      const [y, month, d] = gregorian(day), before = y <= 0;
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
    case 'chinese': case 'dangi': out.number = code >> 1; out.month = out.number - 1; out.leap = (code & 1) === 1; out.year = ((((y - 4) % 60) + 60) % 60) + 1; out.era = Math.floor((y - 4) / 60) + 45; break;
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
/** The year to which the week of a day belongs (ICU's YEAR_WOY), where weeks begin on `first` and one with fewer than `least` days belongs to the year before. */
function yearOfWeek(calendar, day, weekday, first, least) {
  const start = (at) => { let d = at - fieldsOf(calendar, at).day + 1; while (fieldsOf(calendar, d).month > 0) { d--; d -= fieldsOf(calendar, d).day - 1; } return d; };
  const { related } = fieldsOf(calendar, day), begin = start(day), inYear = day - begin, rest = (weekday + 7 - first) % 7, before = (((rest - inYear) % 7) + 7) % 7;
  if (Math.floor((inYear + before) / 7) + (7 - before >= least ? 1 : 0) === 0) return related - 1;
  const left = start(begin + 400) - day; // the days until the next year
  return left <= 6 && (6 - ((rest + left - 1) % 7)) >= least && 7 - rest >= left ? related + 1 : related;
}

// ---- numbers in the digits of a script of its own

const units = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י'], tens = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'], hundreds = ['', 'ק', 'ר', 'ש', 'ת', 'ת״ק', 'ת״ר', 'ת״ש', 'ת״ת', 'תת״ק'];
// (numbers that would be a word better not written)
const otherwise = { __proto__: null, 298: 'רח״צ', 304: 'ד״ש', 344: 'שד״מ', 698: 'תרח״צ', 744: 'תשד״מ' };
/** ICU's rules for Hebrew numbers. */
function hebrewNumber(n) {
  if (n < 0) return `−${hebrewNumber(-n)}`;
  if (n >= 1000) {
    const many = Math.floor(n / 1000), rest = n % 1000, text = many === 1 && rest === 0 ? '' : hebrewNumber(many);
    if (rest === 0) return many === 1 ? 'אלף' : many === 2 ? 'אלפיים' : `${text} אלפים`;
    return `${text}${many > 400 || (many > 10 && many % (many < 100 ? 10 : 100) !== 0) ? '׳' : ''}${hebrewNumber(rest)}`;
  }
  if (n in otherwise) return otherwise[n];
  const low = n % 100, high = hundreds[Math.floor(n / 100)];
  if (n === 0) return '״׳';
  if (low === 0) return n < 500 ? `${high}׳` : high;
  const pair = low === 15 ? 'ט״ו' : low === 16 ? 'ט״ז' : low > 10 && low % 10 !== 0 ? `${tens[Math.floor(low / 10)]}״${units[low % 10]}` : undefined, one = low <= 10 ? units[low] : tens[low / 10];
  return high === '' ? pair ?? `${one}׳` : high.replace('״', '') + (pair ?? `״${one === 'פ' ? 'ף' : one}`);
}
const han = [...'〇一二三四五六七八九'];
/** The number `n` of a year or a day as the locale's long dates have it. */
function ownNumber(system, n) {
  switch (system) {
    case 'hebr': return hebrewNumber(n > 5000 && n < 6000 ? n - 5000 : n); // the millennium goes without saying
    case 'romanlow': return ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii'][n - 1]; // (months)
    case 'jpanyear': return n === 1 ? '元' : `${n}`;
    case 'hanidays': return n === 10 ? '初十' : n === 20 ? '二十' : n === 30 ? '三十' : n < 10 ? `初${han[n]}` : `${n < 20 ? '十' : '廿'}${han[n % 10]}`;
    case 'hanidec': return [...`${n}`].map((c) => han[c] ?? c).join('');
    default: return `${n}`;
  }
}

module.exports = { calendars, isCalendar, calendarOf, calendarsOfRegion, fieldsOf, yearOfWeek, ownNumber };
