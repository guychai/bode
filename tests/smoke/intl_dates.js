'use strict';
// How languages write dates and times: the patterns for what is asked for, styles, hours, calendars and ranges, as Node has them.
const day = 1709219045678, all = { timeZone: 'UTC' };
const show = (locale, options, ...times) => {
  const f = new Intl.DateTimeFormat(locale, { ...all, ...options });
  console.log(`${locale} ${JSON.stringify(options)}: ${times.length > 1 ? f.formatRange(...times) : f.format(times[0] ?? day)}`);
};
const styles = ['full', 'long', 'medium', 'short'];
for (const locale of ['en', 'en-GB', 'de', 'fr', 'es', 'ja', 'zh-Hant', 'ko', 'ar-EG', 'fa', 'he', 'hi', 'ru', 'th', 'lv', 'sr', 'pa-Arab', 'ckb', 'ku-IQ', 'am', 'yue-Hans']) {
  for (const style of styles) show(locale, { dateStyle: style, timeStyle: style });
  show(locale, { month: '2-digit', day: '2-digit' });
  show(locale, { year: 'numeric', month: 'long', weekday: 'short' });
  show(locale, { hour: 'numeric', minute: '2-digit', dayPeriod: 'long' });
  show(locale, { era: 'short', year: '2-digit', month: 'narrow' });
  show(locale, { minute: 'numeric', second: 'numeric', fractionalSecondDigits: 2 });
  show(locale, { day: 'numeric', hour: '2-digit', timeZoneName: 'longOffset' });
}
for (const hours of [{}, { hour12: true }, { hour12: false }, { hourCycle: 'h11' }, { hourCycle: 'h24' }]) for (const locale of ['en', 'de', 'ja-JP', 'el', 'en-u-hc-h23', 'fr-u-hc-h12']) {
  for (const time of [day, 0]) show(locale, { hour: 'numeric', minute: 'numeric', ...hours }, time);
  if (!locale.includes('-hc-') || Object.keys(hours).length === 0) show(locale, { timeStyle: 'medium', ...hours }); // (elsewhere test262 wants it otherwise than V8 does it)
  console.log(new Intl.DateTimeFormat(locale, { hour: 'numeric', ...hours }).resolvedOptions().locale, new Intl.DateTimeFormat(locale, { hour: 'numeric', ...hours }).resolvedOptions().hourCycle);
}
for (const calendar of ['buddhist', 'chinese', 'coptic', 'dangi', 'ethioaa', 'ethiopic', 'hebrew', 'indian', 'islamic-civil', 'islamic-tbla', 'islamic-umalqura', 'iso8601', 'japanese', 'persian', 'roc']) for (const locale of ['en', 'de', 'ja', 'he', 'ar', 'haw']) {
  show(locale, { calendar, dateStyle: 'long' });
  show(locale, { calendar, dateStyle: 'short' });
  show(locale, { calendar, year: 'numeric', month: 'short', era: 'short' }, -3e12);
  show(locale, { calendar, year: 'numeric', month: 'long' }, day, day + 1e10);
}
for (const locale of ['en', 'de', 'ja', 'zh', 'es', 'bg', 'tok']) for (const [options, ...lengths] of [
  [{}, 0, 1e6, 1e8, 1e10, 1e11], [{ dateStyle: 'long' }, 1e8, 1e10, 1e11], [{ dateStyle: 'medium', timeStyle: 'short' }, 1e3, 1e6, 2e7, 1e10], [{ hour: 'numeric', minute: 'numeric' }, 1e6, 3e7, 1e8],
  [{ hour: 'numeric', timeZoneName: 'shortOffset' }, 1e7, 1e10], [{ month: 'short', day: 'numeric' }, 1e8, 1e10, 1e11], [{ year: 'numeric' }, 1e8, 1e11], [{ weekday: 'long' }, 1e8, 1e10], [{ hour: '2-digit', hour12: false, second: '2-digit' }, 1e4, 1e7],
]) for (const length of lengths) show(locale, options, day, day + length);
const parts = (locale, options, a, b) => console.log(locale, new Intl.DateTimeFormat(locale, { ...all, ...options }).formatRangeToParts(a, b).map((p) => `${p.type}=${p.value}(${p.source[0]})`).join(' '));
parts('en', { dateStyle: 'medium' }, day, day + 1e10);
parts('en', { dateStyle: 'medium' }, day, day);
parts('de', { hour: 'numeric', minute: 'numeric', day: 'numeric', month: 'long' }, day, day + 1e7);
parts('ja-u-ca-japanese', { dateStyle: 'full' }, 1.55e12, 1.56e12);

// numbers in letters, first years, and years before the first one
for (const time of [-6.2e13, -5e13, -1e13, 1e12, 1.72e12, 7.3e12]) for (const locale of ['he-u-ca-hebrew', 'ja-u-ca-japanese', 'zh-Hant-HK-u-ca-chinese', 'fa', 'ar-SA-u-ca-islamic-umalqura', 'en-u-ca-roc', 'en-u-ca-iso8601']) if (!/chinese/.test(locale) || time === 1e12) show(locale, { dateStyle: 'long' }, time);

// years whose last two digits are none, empty names of eras between two texts, months from another calendar's names, signs and zones of regions
for (const locale of ['rn', 'sv-u-nu-arab', 'ckb', 'fa']) for (const time of [-55175802360000, -59720920560000]) show(locale, { year: '2-digit', month: 'long', calendar: 'persian' }, time);
for (const [locale, calendar] of [['be-BY', 'coptic'], ['en', 'coptic'], ['ru-KZ', 'coptic']]) console.log(new Intl.DateTimeFormat(locale, { ...all, year: '2-digit', month: 'short', second: '2-digit', calendar }).formatToParts(-55312005980000).map((p) => `${p.type}=${p.value}`).join('|'));
for (const month of ['long', 'short', 'narrow']) for (const calendar of ['chinese', 'dangi']) show('cs', { month, day: 'numeric', calendar });
for (const locale of ['en-MP', 'en-MH', 'en-US', 'en-GB', 'en-CA']) show(locale, { timeStyle: 'long', timeZone: 'America/New_York' });
for (const timeZone of ['-03:30', '-05:00', '+05:30']) for (const timeZoneName of ['shortOffset', 'longOffset']) show('he', { day: 'numeric', timeZone, timeZoneName });
show('ar-KW', { hour: '2-digit', timeZoneName: 'shortOffset', numberingSystem: 'deva', timeZone: 'UTC' });
for (const calendar of ['islamic-tbla', 'gregory']) show('id', { weekday: 'long', calendar }, day + 2592e5);
for (const era of ['narrow', 'short']) for (const time of [-6.9e13, day]) show('en', { era, year: 'numeric', calendar: 'iso8601' }, time);
for (const name of ['era', 'year', 'month', 'day', 'hour', 'minute', 'second', 'date', 'time', 'type']) Object.defineProperty(Object.prototype, name, { configurable: true, set() { throw new Error(`setter of ${name}`); } });
for (const locale of ['nl', 'ja']) { show(locale, { dateStyle: 'medium', timeStyle: 'short' }); show(locale, { month: 'short', day: 'numeric', hour: 'numeric' }, day, day + 1e9); }
for (const name of ['era', 'year', 'month', 'day', 'hour', 'minute', 'second', 'date', 'time', 'type']) delete Object.prototype[name];

const zoned = Temporal.ZonedDateTime.from('2024-02-29T15:04:05.678+01:00[Europe/Berlin]');
for (const locale of ['en', 'de', 'ja']) for (const value of [zoned, zoned.toPlainDateTime(), zoned.toPlainDate(), zoned.toPlainTime(), zoned.toInstant()]) {
  console.log(value.toLocaleString(locale, { timeZone: value === zoned ? undefined : 'UTC' }));
  if (value !== zoned && locale !== 'ja') console.log(value.toLocaleString(locale, { timeZone: 'UTC', ...(value.day === undefined && value.hour !== undefined ? {} : { dateStyle: 'long' }) }));
}
// (its long pattern is longer than what ICU looks at)
console.log(new Intl.DateTimeFormat('tok', { dateStyle: 'long', calendar: 'iso8601' }).format(Temporal.PlainYearMonth.from('2011-02')));
{
  const f = new Intl.DateTimeFormat('tok', { dateStyle: 'long', timeStyle: 'full', timeZone: 'UTC' }), dates = new Temporal.PlainDate(1942, 5, 3);
  for (const value of [dates, dates.withCalendar('gregory').toPlainYearMonth()]) console.log(f.format(value));
}
// a day alone, in two eras
for (const locale of ['en', 'fr', 'ja']) for (const o of [{ day: 'numeric' }, { month: 'short' }]) console.log(new Intl.DateTimeFormat(locale, { ...o, calendar: 'japanese', timeZone: 'UTC' }).formatRange(Date.UTC(2019, 3, 3), Date.UTC(2019, 4, 5)));
