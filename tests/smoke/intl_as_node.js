'use strict';
// Numbers and times in languages that write them in ways of their own, and what errors of Intl say.
const assert = require('node:assert');

const dollars = { style: 'currency', currency: 'USD' }, percent = { style: 'percent' }, powers = { notation: 'scientific' };
for (const [locale, options, n, text] of [
  ['he', {}, -1.5, '\u200e-1.5'],
  ['ar-EG', {}, -1234.5, '\u061c-١٬٢٣٤٫٥'],
  ['fa', {}, -1.5, '\u200e−۱٫۵'],
  ['ur', {}, -1.5, '\u200e-1.5'],
  ['ar-EG', percent, 0.5, '٥٠٪\u061c'],
  ['fa', percent, -0.5, '\u200e−۵۰٪'],
  ['ar-EG', dollars, -5, '\u061c-\u200f٥٫٠٠\u00a0US$'],
  ['he', dollars, -5, '\u200f\u200e-5.00\u00a0\u200f$'],
  ['ar-EG', powers, 12345, '١٫٢٣٥أس٤'],
  ['sv', powers, 12345, '1,235×10^4'],
  ['hi', {}, 1234567, '12,34,567'],
  ['hi', dollars, 1234567, '$12,34,567.00'],
  ['en-IN', { notation: 'compact' }, 1234567, '12L'],
]) assert.strictEqual(JSON.stringify(new Intl.NumberFormat(locale, options).format(n)), JSON.stringify(text), `${locale} ${n}`);

const when = new Date(Date.UTC(2024, 0, 2, 3, 4)), hour = { weekday: 'long', hour: 'numeric', timeZone: 'UTC' };
assert.strictEqual(when.toLocaleString('en-US', hour), 'Tuesday 3 AM');
assert.strictEqual(when.toLocaleString('en-GB', hour), 'Tuesday, 03');
assert.strictEqual(when.toLocaleString('de', hour), 'Dienstag, 03 Uhr');

for (const [what, text] of [
  [() => new Intl.NumberFormat('x_y'), "RangeError: Invalid language tag: x_y"],
  [() => new Intl.NumberFormat('en', { style: 'currency' }), "TypeError: Currency code is required with currency style."],
  [() => new Intl.DateTimeFormat('en', { timeZone: 'No/Where' }), "RangeError: Invalid time zone specified: No/Where"],
  [() => new Intl.NumberFormat('en', { style: 'x' }), "RangeError: Value x out of range for Intl.NumberFormat options property style"],
  [() => (1).toLocaleString('en', { maximumFractionDigits: 200 }), "RangeError: maximumFractionDigits value is out of range."],
  [() => Intl.getCanonicalLocales('a'), "RangeError: Invalid language tag: a"],
  [() => new Intl.DisplayNames('en', {}), "TypeError: invalid_argument"],
]) {
  let e;
  try { what(); } catch (x) { e = x; }
  assert.strictEqual(`${e}`, text);
}

// ranges have categories of their own
const days = (l, ...range) => new Intl.NumberFormat(l, { style: 'unit', unit: 'day', unitDisplay: 'long' }).formatRange(...range);
assert.deepStrictEqual([[0, 1], [2, 1], [1, 1], [1, 2]].map((r) => days('en', ...r)), ['0–1 days', '2–1 days', '~1 day', '1–2 days']);
assert.strictEqual(days('pl', 2, 1), '2–1 dnia');
assert.strictEqual(days('ar', 1, 2), '1–2 يوم');
for (const [l, a, b, category] of [['en', 0, 1, 'other'], ['fr', 0, 1, 'one'], ['sl', 1, 1, 'few'], ['ar', 0, 1, 'zero'], ['cy', 0, 2, 'two'], ['ja', 1, 1, 'other']]) assert.strictEqual(new Intl.PluralRules(l).selectRange(a, b), category, l);
assert.throws(() => new Intl.NumberFormat('en').formatRange(1), { name: 'TypeError', message: 'Invalid end : undefined' });
assert.throws(() => new Intl.PluralRules('en').selectRange(NaN, 1), { name: 'RangeError', message: 'Invalid startRange : NaN' });
assert.strictEqual(new Date(NaN).toLocaleString('en', { timeZone: 'No/Where' }), 'Invalid Date');
// languages with digits of their own, and with a name for NaN
for (const [l, range, nan] of [
  ['ar-EG', '١١–٢٢', 'ليس\xa0رقمًا'], ['fa', '۱۱–۲۲', 'ناعدد'], ['bn', '১১–২২', 'NaN'], ['mr', '११–२२', 'NaN'],
  ['my', '၁၁ - ၂၂', 'ဂဏန်းမဟုတ်သော'], ['ur-IN', '۱۱–۲۲', 'NaN'], ['en-u-nu-arab', '١١–٢٢', 'NaN'],
]) {
  const f = new Intl.NumberFormat(l);
  assert.deepStrictEqual([f.formatRange(11, 22), f.format(NaN)], [range, nan]);
}
// times of Temporal with their zone: hours have two digits there where a Date's have one, and +00:00 is called as Greenwich is
for (const [zone, texts] of [
  ['Europe/Berlin', ['01/01/1970, 01:00:00 CET', '1.1.1970, 01:00:00 MEZ', '01 Uhr Mitteleurop\u00e4ische Normalzeit']],
  ['+05:30', ['01/01/1970, 05:30:00 GMT+5:30', '1.1.1970, 05:30:00 GMT+5:30', '05 Uhr GMT+05:30']],
  ['+00:00', ['01/01/1970, 00:00:00 GMT', '1.1.1970, 00:00:00 GMT+0', '00 Uhr Mittlere Greenwich-Zeit']],
]) {
  const t = new Temporal.ZonedDateTime(0n, zone);
  assert.deepStrictEqual([t.toLocaleString('en-GB'), t.toLocaleString('de'), t.toLocaleString('de', { hour: 'numeric', timeZoneName: 'long' })], texts);
}
assert.strictEqual(new Date(0).toLocaleString('en-GB', { timeZone: 'Europe/Berlin', timeZoneName: 'short' }), '01/01/1970, 1:00:00 CET');
console.log('ok');
