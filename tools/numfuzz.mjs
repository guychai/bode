#!/usr/bin/env node
// Intl.NumberFormat: bode and Node have to write numbers and ranges of them alike.
//
//   node tools/numfuzz.mjs [locales...] [--count N] [--seed N] [--bin PATH] [--node PATH] [--jobs N] [--show N]
//
// locales  which to try (default: all that there are)
// --count  how many random formats (default 20000); besides them each locale has a few usual formats
// --show   how many differences are shown (default 20)
import { fileURLToPath } from 'node:url';
import { compare, dice, print, shared } from './localefuzz.mjs';

const USUAL = [{}, { useGrouping: 'always', minimumFractionDigits: 1 }, { style: 'percent', maximumFractionDigits: 1 }, { style: 'currency', currency: 'EUR' }, { style: 'currency', currency: 'USD', currencySign: 'accounting' }, { style: 'currency', currency: 'CHF', currencyDisplay: 'code' },
  { style: 'currency', currency: 'JPY', currencyDisplay: 'name' }, { notation: 'compact' }, { notation: 'compact', compactDisplay: 'long' }, { notation: 'compact', style: 'currency', currency: 'GBP' }, { notation: 'scientific' }, { style: 'unit', unit: 'kilometer-per-hour' }];
const NUMBERS = [0, -0, 1, -1, 2, 3, 5, 11, 21, 42, 0.5, 1.5, -2.5, 99.995, 999, 1000, 1500, 9999.5, 12000, 999999, 1e6, 2e6, 1e9, 2.5e12, 1e15, 1e21, 0.1, 0.005, 1e-7, NaN, Infinity, -Infinity, 12345678901234567890n, -5n, '1234567890.123456789', '-0.00', '1e400'];
const { units, currencies } = shared(), COMPOUND = ['kilometer-per-hour', 'mile-per-gallon', 'liter-per-kilometer', 'gram-per-second', 'megabyte-per-day'], CURRENCIES = currencies.split(' '), DIGITS = ['latn', 'arab', 'arabext', 'deva', 'beng', 'hanidec', 'thai', 'mymr', 'adlm'];

/** Random options. Each is there once in `often`, on average. */
function options({ below, of }) {
  const o = {}, maybe = (name, values, often) => { if (below(often) === 0) o[name] = of(values); };
  maybe('style', ['percent', 'currency', 'currency', 'unit'], 2);
  if (o.style === 'currency') { o.currency = below(2) ? of(CURRENCIES) : of(['USD', 'EUR', 'JPY', 'GBP', 'INR', 'CHF', 'XXX', 'QQQ']); maybe('currencyDisplay', ['code', 'symbol', 'narrowSymbol', 'name'], 2); maybe('currencySign', ['standard', 'accounting'], 3); }
  if (o.style === 'unit') { o.unit = below(5) ? of(units) : of(COMPOUND); maybe('unitDisplay', ['short', 'narrow', 'long'], 2); }
  maybe('notation', ['standard', 'scientific', 'engineering', 'compact', 'compact', 'compact'], 2); maybe('compactDisplay', ['short', 'long'], 2); maybe('signDisplay', ['auto', 'never', 'always', 'exceptZero', 'negative'], 3); maybe('useGrouping', [true, false, 'min2', 'auto', 'always'], 3);
  maybe('minimumIntegerDigits', [1, 2, 5], 12); maybe('minimumFractionDigits', [0, 1, 2, 5], 8); maybe('maximumFractionDigits', [0, 1, 2, 5, 8], 6); maybe('minimumSignificantDigits', [1, 2, 3], 12); maybe('maximumSignificantDigits', [1, 3, 5], 10);
  maybe('roundingMode', ['ceil', 'floor', 'expand', 'trunc', 'halfCeil', 'halfFloor', 'halfExpand', 'halfTrunc', 'halfEven'], 6); maybe('roundingPriority', ['auto', 'morePrecision', 'lessPrecision'], 10); maybe('roundingIncrement', [1, 2, 5, 10, 25, 50, 100], 25); maybe('trailingZeroDisplay', ['auto', 'stripIfInteger'], 8);
  maybe('numberingSystem', DIGITS, 6);
  if (o.unit === 'week') delete o.trailingZeroDisplay; // (V8 tells "auto" for it, as it looks for "/w" in "unit/week")
  return o;
}
// Where ICU has a pattern of its own for the region's currency, it puts the name of another one in the middle of the number: "0E Tunisian dinars0".
const isSpoilt = (locale, o) => o.currencyDisplay === 'name' && /^(?:tr-TR|kea-CV|pt-CV|en-(?:AT|BE|CY|DE|EE|ES|FI|FR|GR|HR|IE|IT|LT|LV|MT|NL|PT|SI|SK))$/.test(locale);
const shown = (v) => (typeof v === 'bigint' ? `${v}n` : typeof v === 'string' ? JSON.stringify(v) : Object.is(v, -0) ? '-0' : String(v));
const attempt = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
/** Prints a line for each format, from the one numbered `from`. */
function child(locales, seed, count, from) {
  for (let n = from; n < locales.length * USUAL.length; n++) {
    const locale = locales[Math.floor(n / USUAL.length)], o = USUAL[n % USUAL.length], f = new Intl.NumberFormat(locale, o);
    print(n, `${locale} ${JSON.stringify(o)}`, [f.format(1), f.format(-1234.56), f.format(12345678), f.format(NaN), f.formatRange(1, 3), f.formatRange(-5000, 2e6), f.formatRange(7, 7), f.resolvedOptions()]);
  }
  for (let n = Math.max(from - locales.length * USUAL.length, 0); n < count; n++) {
    const d = dice(Math.imul(seed, 0x9E3779B1) ^ Math.imul(n + 1, 0x85EBCA6B)), { below, of } = d, locale = of(locales), o = options(d), kind = below(10), number = () => (below(3) ? of(NUMBERS) : below(2e6) / 10 ** below(7) * 10 ** below(9) * (below(4) ? 1 : -1)), near = (v) => (o.roundingIncrement > 1 && typeof v === 'number' ? Number(v.toPrecision(14)) : v), a = near(number()), b = below(12) ? near(number()) : a;
    // (`near`: with an increment ICU cuts a double to about 15 digits before it rounds, so that "floor" to steps of 0.02 makes more of 1551.4999999999998 than it is)
    if (isSpoilt(locale, o)) delete o.currencyDisplay;
    // (Node takes digits apart in exponents that are two code units each)
    if ((o.numberingSystem === 'adlm' || /^(?:ff-Adlm|ccp)/.test(locale)) && (o.notation === 'scientific' || o.notation === 'engineering')) delete o.notation;
    // (Node writes ranges with the digits of the language if an option asks for Latin ones)
    if ((kind === 4 || kind === 5) && o.numberingSystem === 'latn') delete o.numberingSystem;
    const result = attempt(() => {
      // (plural forms of BigInts and long texts are those of the standard, see "STANDARD" in number.js)
      if (kind === 8) { const p = new Intl.PluralRules(locale, { ...o, type: below(2) ? 'cardinal' : 'ordinal' }); return [[Number(a), Number(b), 0, 1, 2, 3, 5, 11, 21, 1.5, 1e3, 1e6].map((v) => p.select(v)), p.resolvedOptions()]; }
      if (kind === 9) { const r = new Intl.RelativeTimeFormat(locale, { style: of(['long', 'short', 'narrow']), numeric: of(['always', 'auto']) }), unit = of(['second', 'minute', 'hours', 'day', 'week', 'months', 'quarter', 'year']); return [a, b, 0, -0, 1, -1, 2, -2, 5, -1.5, 1e3].map((v) => attempt(() => [r.format(v, unit), r.formatToParts(v, unit)])); }
      const f = new Intl.NumberFormat(locale, o);
      if (kind === 3) return f.formatToParts(a);
      if (kind === 4) return f.formatRange(a, b);
      if (kind === 5) return f.formatRangeToParts(a, b).map((p) => [p.type, p.value, p.source]);
      if (kind === 6) return f.resolvedOptions();
      return kind === 7 ? [a, b, 0, 1, 2, 1e3, 1e4, 1e5, 1e6].map((v) => f.format(v)) : f.format(a);
    });
    print(locales.length * USUAL.length + n, `${locale} ${JSON.stringify(o)} ${shown(a)} ${shown(b)} ${['format', 'format', 'format', 'parts', 'range', 'parts of a range', 'options', 'several', 'plural', 'relative'][kind]}`, result);
  }
}
await compare(fileURLToPath(import.meta.url), USUAL.length, child);
