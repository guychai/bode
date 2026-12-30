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
console.log('ok');
