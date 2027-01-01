'use strict';
// Numbers, currencies, units, ranges and plurals in many languages; what they give is what Node.js gives.
const show = (locale, options, ...values) => { const f = new Intl.NumberFormat(locale, options); console.log(locale, JSON.stringify(options), values.map((v) => f.format(v)).join(' | ')); };
const some = [0, -1, 1.5, 1234.5, 12345678.125, -1e-7];
for (const locale of ['en', 'de', 'de-AT', 'de-CH', 'fr', 'es', 'es-MX', 'pt', 'pt-PT', 'pl', 'hi', 'bn', 'ar-EG', 'fa', 'he', 'ja', 'sw', 'gsw', 'mr', 'my', 'en-IN', 'it-CH']) {
  show(locale, {}, ...some);
  show(locale, { style: 'percent', maximumFractionDigits: 1 }, 0.125, -12);
  for (const currency of ['EUR', 'USD', 'JPY']) show(locale, { style: 'currency', currency }, 1234.5, -1);
  show(locale, { style: 'currency', currency: 'EUR', currencySign: 'accounting', currencyDisplay: 'narrowSymbol' }, -1234.5);
  show(locale, { style: 'currency', currency: 'CHF', currencyDisplay: 'name' }, 1, 2, 1.5);
  for (const compactDisplay of ['short', 'long']) show(locale, { notation: 'compact', compactDisplay }, 999, 1000, 12345, 1e6, 2.55e9, 3e13, 1e16);
  show(locale, { notation: 'compact', style: 'currency', currency: 'USD' }, 12345, -1e6);
  for (const notation of ['scientific', 'engineering']) show(locale, { notation, maximumFractionDigits: 2 }, 12345, -1e-7, Infinity, NaN);
  for (const unitDisplay of ['short', 'long', 'narrow']) show(locale, { style: 'unit', unit: 'kilometer-per-hour', unitDisplay }, 1, 50.5);
  const f = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  console.log(f.formatRange(3, 5), f.formatRange(2.9, 3.1), JSON.stringify(f.formatRangeToParts(-3, 5e4).map((p) => [p.type, p.value, p.source])));
}
// currencies that a region writes in a way of its own, and with them others
for (const locale of ['tr-TR', 'tr', 'pt-CV', 'en-NL', 'en-AT', 'es-UY', 'lv', 'de-LI']) for (const currency of ['TRY', 'CVE', 'EUR', 'LVL', 'UYU']) show(locale, { style: 'currency', currency }, 12345.5, -2);
// signs, grouping and rounding
for (const signDisplay of ['auto', 'always', 'never', 'exceptZero', 'negative']) for (const locale of ['en', 'sv', 'ar']) show(locale, { signDisplay, style: 'currency', currency: 'SEK', currencySign: 'accounting' }, -0, 0, 5, -5);
for (const useGrouping of ['auto', 'always', 'min2', false]) for (const locale of ['es', 'pl', 'en-IN']) for (const notation of ['standard', 'compact']) show(locale, { useGrouping, notation }, 1234, 12345, 1e16);
for (const options of [{ roundingIncrement: 5, maximumFractionDigits: 2, minimumFractionDigits: 2 }, { maximumSignificantDigits: 3 }, { trailingZeroDisplay: 'stripIfInteger', minimumFractionDigits: 2 }, { roundingMode: 'halfEven', maximumFractionDigits: 0 }, { maximumSignificantDigits: 2, maximumFractionDigits: 1, roundingPriority: 'morePrecision' }]) show('en', options, 1.125, 2.5, 100, 1234.567);
show('en', { maximumFractionDigits: 20 }, 12345678901234567890n, '1234567890.12345678901234567891');
show('tok', {}, 999, 99, 1234567);
show('en', { style: 'currency', currency: 'USD', currencyDisplay: 'code', numberingSystem: 'hanidec' }, 1, -1); // (Han digits are letters, which need no space)
show('en', { style: 'currency', currency: 'USD', currencyDisplay: 'code' }, 1, -1);
show('ru', { style: 'unit', unit: 'meter', unitDisplay: 'long' }, 12345678901234567890n, 12345678901234567891n, 100000000000000000001n, 21, 1.5);
for (const [locale, options, ...ends] of [
  ['ko', { style: 'unit', unit: 'gram-per-second', unitDisplay: 'long', signDisplay: 'always', numberingSystem: 'arab' }, 4, 7],
  ['ru', { style: 'unit', unit: 'meter', notation: 'compact', signDisplay: 'always' }, 4000, 7000],
  ['en', { signDisplay: 'never' }, -Infinity, Infinity], ['en', { signDisplay: 'never' }, -0, 0],
]) console.log(locale, new Intl.NumberFormat(locale, options).formatRange(...ends));
// plurals: the digits that are shown decide, not the number alone
for (const locale of ['en', 'tr', 'es', 'fr', 'pt', 'pl', 'ru', 'ar', 'lv', 'mk', 'be', 'cy', 'sl', 'he', 'da', 'ga', 'fil', 'ksh']) {
  for (const options of [{}, { minimumFractionDigits: 1 }, { type: 'ordinal' }, { notation: 'compact' }]) {
    const rules = new Intl.PluralRules(locale, options);
    console.log(locale, JSON.stringify(options), rules.resolvedOptions().pluralCategories.join(), [0, 1, 1.5, 2, 3, 5, 8, 11, 21, 101, 1e6, 1234567].map((n) => rules.select(n)).join(' '), rules.selectRange(0, 1), rules.selectRange(1, 2));
  }
}
for (const locale of ['sr', 'sr-Latn', 'sr-Cyrl-ME', 'sr-Cyrl-BA']) for (const [currency, currencyDisplay] of [['BAM', 'symbol'], ['BYN', 'narrowSymbol'], ['BAM', 'name']]) console.log(locale, currency, new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay }).format(-5.5));
