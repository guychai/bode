'use strict';
// Intl.NumberFormat and Intl.PluralRules, on exact decimal numbers.
const shared = require('internal/intl/shared');
const { adopt, kinds, incompatible, slotsOf, define, getOption, numberOption, coerceOptions, optionsObject, canonicalizeList, resolveLocale, dataFor, supportedLocalesOf, isType, isNumberingSystem, digitsOf } = require('internal/intl/locale');
const { select, selectWhole, rangeCategory, categories } = require('internal/intl/plurals');

const units = new Set(shared.units), isUnit = (u) => units.has(u) || (u.split('-per-').length === 2 && u.split('-per-').every((p) => units.has(p)));

// ---- decimals: { sign: 1 | -1, digits: string without leading zeros, point: digits before the decimal point, special }

const zero = (sign) => ({ sign, digits: '', point: 0, special: undefined });
/** Without the zeros at the end; an expression would look at each run of zeros again from each of them. */
function withoutZeros(s) {
  let n = s.length;
  while (n > 0 && s.charCodeAt(n - 1) === 48) n--;
  return s.slice(0, n);
}
function fromText(text) {
  const m = /^(-?)(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(text);
  const all = m[2] + m[3], lead = /^0*/.exec(all)[0].length, digits = withoutZeros(all.slice(lead)), sign = m[1] ? -1 : 1;
  return digits === '' ? zero(sign) : { sign, digits, point: m[2].length - lead + Number(m[4] ?? 0), special: undefined };
}
function fromNumber(n) {
  if (Number.isNaN(n)) return { sign: 1, digits: '', point: 0, special: 'nan' };
  if (n === Infinity || n === -Infinity) return { sign: n < 0 ? -1 : 1, digits: '', point: 0, special: 'infinity' };
  return n === 0 ? zero(Object.is(n, -0) ? -1 : 1) : fromText(String(n));
}
/** What a value given to format() stands for; strings keep all their digits. */
function toDecimal(value) {
  if (typeof value === 'number') return fromNumber(value);
  if (value !== null && typeof value === 'object') { value = toPrimitive(value); }
  if (typeof value === 'bigint') return fromText(`${value}`);
  if (typeof value !== 'string') return fromNumber(Number(value));
  const text = value.trim();
  if (text === '') return zero(1);
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) { const d = fromText(text.replace('+', text[0] === '+' ? '' : '+')); return d.digits !== '' && d.point > 309 ? { ...d, digits: '', point: 0, special: 'infinity' } : d.digits !== '' && d.point < -400 ? zero(d.sign) : d; }
  if (/^0[box]/i.test(text)) { try { return fromText(`${BigInt(text)}`); } catch { return fromNumber(NaN); } }
  return fromNumber(Number(text));
}
function toPrimitive(o) {
  const f = o[Symbol.toPrimitive];
  if (f !== undefined && f !== null) { const v = Reflect.apply(f, o, ['number']); if (v === null || typeof v !== 'object') return v; throw new TypeError('Cannot convert object to primitive value'); }
  for (const k of ['valueOf', 'toString']) if (typeof o[k] === 'function') { const v = o[k](); if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return v; }
  throw new TypeError('Cannot convert object to primitive value');
}
const toNumber = (d) => (d.special === 'nan' ? NaN : d.special ? d.sign * Infinity : d.sign * Number(`0.${d.digits || '0'}e${d.point}`));

/** Rounds to a multiple of `increment` at 10^-places. */
function roundAt(d, places, mode, increment = 1) {
  const keep = d.point + places; // digits that stay
  if (d.digits === '' || (d.digits.length <= keep && increment === 1)) return d;
  let kept, rest; // the number in units of 10^-places, and how what is left compares with half an increment: -1, 0, 1; undefined for nothing left
  if (increment === 1) {
    kept = BigInt(keep > 0 ? d.digits.slice(0, keep) : '0');
    const tail = keep >= 0 ? d.digits.slice(keep) : `${'0'.repeat(-keep)}${d.digits}`;
    rest = tail === '' ? undefined : tail[0] > '5' || (tail[0] === '5' && tail.length > 1) ? 1 : tail === '5' ? 0 : -1;
  } else {
    const scale = Math.max(d.digits.length - keep, 0), whole = BigInt(d.digits + '0'.repeat(Math.max(keep - d.digits.length, 0))), step = BigInt(increment) * 10n ** BigInt(scale);
    kept = whole / step;
    const left = whole % step;
    rest = left === 0n ? undefined : left * 2n > step ? 1 : left * 2n === step ? 0 : -1;
  }
  let up = false;
  if (rest !== undefined) {
    switch (mode) {
      case 'ceil': up = d.sign > 0; break;
      case 'floor': up = d.sign < 0; break;
      case 'expand': up = true; break;
      case 'trunc': up = false; break;
      case 'halfCeil': up = rest > 0 || (rest === 0 && d.sign > 0); break;
      case 'halfFloor': up = rest > 0 || (rest === 0 && d.sign < 0); break;
      case 'halfTrunc': up = rest > 0; break;
      case 'halfEven': up = rest > 0 || (rest === 0 && kept % 2n === 1n); break;
      default: up = rest >= 0;
    }
  }
  if (up) kept += 1n;
  const text = `${kept * BigInt(increment)}`;
  if (text === '0') return zero(d.sign);
  return { sign: d.sign, digits: withoutZeros(text), point: text.length - places, special: undefined };
}
/** Where digits end, as places after the decimal point. */
const placesOf = (d) => Math.max(d.digits.length - d.point, 0);
/** Applies the digit options: { value, places } where places is the least number of fraction digits to show. */
function roundTo(d, o) {
  if (d.special) return { value: d, places: 0 };
  const bySignificant = () => { const value = d.digits === '' ? d : roundAt(d, o.maximumSignificantDigits - d.point, o.roundingMode); return { value, places: Math.max(o.minimumSignificantDigits - (value.digits === '' ? 1 : value.point), 0), magnitude: d.digits === '' ? 1 - o.maximumSignificantDigits : d.point - o.maximumSignificantDigits }; };
  const byFraction = () => ({ value: roundAt(d, o.maximumFractionDigits, o.roundingMode, o.roundingIncrement), places: o.minimumFractionDigits, magnitude: -o.maximumFractionDigits });
  let r;
  if (o.rounding === 'significantDigits') r = bySignificant();
  else if (o.rounding === 'fractionDigits') r = byFraction();
  else {
    const s = bySignificant(), f = byFraction(), sFiner = s.magnitude <= f.magnitude;
    r = (o.rounding === 'morePrecision') === sFiner ? s : f;
  }
  if (o.trailingZeroDisplay === 'stripIfInteger' && placesOf(r.value) === 0) r.places = 0;
  return r;
}

// ---- options

function digitOptions(slots, options, minDefault, maxDefault, notation, compactDefault) {
  const mnid = numberOption(options.minimumIntegerDigits, 1, 21, 1, 'minimumIntegerDigits');
  let mnfd = options.minimumFractionDigits, mxfd = options.maximumFractionDigits, mnsd = options.minimumSignificantDigits, mxsd = options.maximumSignificantDigits;
  slots.minimumIntegerDigits = mnid;
  const increment = numberOption(options.roundingIncrement, 1, 5000, 1, 'roundingIncrement');
  if (![1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000].includes(increment)) throw new RangeError('roundingIncrement value is out of range.');
  const mode = getOption(options, 'roundingMode', 'string', ['ceil', 'floor', 'expand', 'trunc', 'halfCeil', 'halfFloor', 'halfExpand', 'halfTrunc', 'halfEven'], 'halfExpand');
  const priority = getOption(options, 'roundingPriority', 'string', ['auto', 'morePrecision', 'lessPrecision'], 'auto');
  const zeros = getOption(options, 'trailingZeroDisplay', 'string', ['auto', 'stripIfInteger'], 'auto');
  if (increment !== 1) maxDefault = minDefault;
  Object.assign(slots, { roundingIncrement: increment, roundingMode: mode, trailingZeroDisplay: zeros });
  const hasSd = mnsd !== undefined || mxsd !== undefined, hasFd = mnfd !== undefined || mxfd !== undefined;
  let needSd = true, needFd = true;
  if (priority === 'auto') { needSd = hasSd; if (needSd || (!hasFd && compactDefault && notation === 'compact')) needFd = false; }
  if (needSd) {
    if (hasSd) { slots.minimumSignificantDigits = mnsd = numberOption(mnsd, 1, 21, 1, 'minimumSignificantDigits'); slots.maximumSignificantDigits = numberOption(mxsd, mnsd, 21, 21, 'maximumSignificantDigits'); } else { slots.minimumSignificantDigits = 1; slots.maximumSignificantDigits = 21; }
  }
  if (needFd) {
    if (hasFd) {
      mnfd = numberOption(mnfd, 0, 100, undefined, 'minimumFractionDigits'); mxfd = numberOption(mxfd, 0, 100, undefined, 'maximumFractionDigits');
      if (mnfd === undefined) mnfd = Math.min(minDefault, mxfd); else if (mxfd === undefined) mxfd = Math.max(maxDefault, mnfd); else if (mnfd > mxfd) throw new RangeError('maximumFractionDigits value is out of range.');
      slots.minimumFractionDigits = mnfd; slots.maximumFractionDigits = mxfd;
    } else { slots.minimumFractionDigits = minDefault; slots.maximumFractionDigits = maxDefault; }
  }
  if (!needSd && !needFd) Object.assign(slots, { minimumFractionDigits: 0, maximumFractionDigits: 0, minimumSignificantDigits: 1, maximumSignificantDigits: 2, rounding: 'morePrecision', roundingPriority: 'morePrecision' });
  else if (priority !== 'auto') { slots.rounding = priority; slots.roundingPriority = priority; } else { slots.rounding = hasSd ? 'significantDigits' : 'fractionDigits'; slots.roundingPriority = 'auto'; }
  if (increment !== 1) {
    if (slots.rounding !== 'fractionDigits') throw new TypeError('RoundingType is not fractionDigits');
    if (slots.maximumFractionDigits !== slots.minimumFractionDigits) throw new RangeError('roundingIncrement value is out of range.');
  }
}
function numberingOption(options) {
  const nu = getOption(options, 'numberingSystem', 'string');
  if (nu !== undefined && !isType(nu)) throw new RangeError(`Invalid numberingSystem : ${nu}`);
  return nu;
}
function setUp(locales, options) {
  const requested = canonicalizeList(locales, 'Intl.NumberFormat');
  options = coerceOptions(options);
  const s = { __proto__: null, kind: 'NumberFormat' };
  getOption(options, 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
  const r = resolveLocale('NumberFormat', requested, { nu: numberingOption(options) }, { nu: isNumberingSystem });
  s.locale = r.locale;
  s.data = dataFor(r.dataLocale);
  s.numberingSystem = r.nu ?? s.data.numberingSystem;
  s.language = s.data.language;
  s.style = getOption(options, 'style', 'string', ['decimal', 'percent', 'currency', 'unit'], 'decimal');
  const currency = getOption(options, 'currency', 'string');
  if (currency === undefined) { if (s.style === 'currency') throw new TypeError('Currency code is required with currency style.'); } else if (!/^[a-z]{3}$/i.test(currency)) throw new RangeError(`Invalid currency code : ${currency}`);
  const currencyDisplay = getOption(options, 'currencyDisplay', 'string', ['code', 'symbol', 'narrowSymbol', 'name'], 'symbol'), currencySign = getOption(options, 'currencySign', 'string', ['standard', 'accounting'], 'standard');
  const unit = getOption(options, 'unit', 'string');
  if (unit === undefined) { if (s.style === 'unit') throw new TypeError("Invalid unit argument for Intl.NumberFormat() ''"); } else if (!isUnit(unit)) throw new RangeError(`Invalid unit argument for Intl.NumberFormat() '${unit}'`);
  const unitDisplay = getOption(options, 'unitDisplay', 'string', ['short', 'narrow', 'long'], 'short');
  if (s.style === 'currency') { s.currency = currency.toUpperCase(); s.currencyDisplay = currencyDisplay; s.currencySign = currencySign; }
  if (s.style === 'unit') { s.unit = unit; s.unitDisplay = unitDisplay; }
  s.notation = getOption(options, 'notation', 'string', ['standard', 'scientific', 'engineering', 'compact'], 'standard');
  const digits = s.style === 'currency' && s.notation === 'standard' ? shared.currencyDigits[s.currency] ?? 2 : 0;
  digitOptions(s, options, digits, s.style === 'currency' && s.notation === 'standard' ? digits : s.style === 'percent' ? 0 : 3, s.notation, true);
  const compactDisplay = getOption(options, 'compactDisplay', 'string', ['short', 'long'], 'short');
  let fallback = 'auto';
  if (s.notation === 'compact') { s.compactDisplay = compactDisplay; fallback = 'min2'; }
  let grouping = options.useGrouping;
  if (grouping === undefined) grouping = fallback;
  else if (grouping === true) grouping = 'always';
  else if (!grouping) grouping = false;
  else {
    grouping = `${grouping}`;
    if (grouping === 'true' || grouping === 'false') grouping = fallback;
    else if (!['min2', 'auto', 'always'].includes(grouping)) throw new RangeError(`Value ${grouping} out of range for Intl.NumberFormat options property useGrouping`);
  }
  s.useGrouping = grouping;
  s.signDisplay = getOption(options, 'signDisplay', 'string', ['auto', 'never', 'always', 'exceptZero', 'negative'], 'auto');
  s.form = null;
  return s;
}

// ---- formatting

const native = (text, digits) => (digits === undefined ? text : text.replace(/\d/g, (d) => digits[d]));
/** Symbols of digits that are not Latin where they differ. */
const nativeSymbols = (s) => (s.numberingSystem === 'arab' ? ['٫', '٬', '\u061c-', '\u061c+', '٪\u061c', s.data.numbers.symbols[5]] : s.numberingSystem === 'arabext' ? ['٫', '٬', ...(s.data.language === 'fa' ? s.data.numbers.symbols.slice(2, 4) : ['\u200e-\u200e', '\u200e+\u200e']), '٪', s.data.numbers.symbols[5]] : s.data.numbers.symbols);

/** The same, with the marks that keep signs in place beside text that runs to the left: Latin digits have them in the patterns only. */
function symbolsOf(s) {
  const symbols = nativeSymbols(s);
  if (s.style === 'percent' || (s.style === 'currency' && s.currencyDisplay !== 'name') || s.numberingSystem === 'arab' || (s.numberingSystem === 'arabext' && s.data.language !== 'fa') || s.data.numbers.percent[1][0] !== '\u200e') return symbols;
  return symbols.with(2, `\u200e${symbols[2]}`).with(3, `\u200e${symbols[3]}`);
}
const separators = { '__proto__': null, 'el': 'e', 'et': '×10^', 'ksh': '×10^', 'lt': '×10^', 'se': '·10^', 'sk': 'e', 'sl': 'e', 'sv': '×10^', 'uk': '\u0415' };
/** What stands before an exponent. */
const separatorOf = ({ numberingSystem, locale }, language = locale.split('-')[0]) => (numberingSystem === 'arab' ? (language === 'ar' || language === 'ars' ? 'أس' : 'اس') : numberingSystem === 'arabext' ? '×۱۰^' : separators[language] ?? 'E');

const thousands = { '__proto__': null, 'percent': /^(?:kok|kxv|ml|mr|or|te)$/, 'currency': /^(?:ml|mr|or)$/, 'accounting': /^(?:as|brx|en|kxv|ml|mr|or|pa|sa|ta|te)$/ };
/** Whether a language that groups digits as in 12,34,567 does so for all kinds of numbers. */
function hasLakhs(s) {
  if (s.style !== 'percent' && (s.style !== 'currency' || s.currencyDisplay === 'name')) return true;
  const language = s.locale.split('-')[0];
  return !(thousands[s.currencySign === 'accounting' ? 'accounting' : s.style].test(language) || (s.style === 'percent' && ((language === 'bn' && s.numberingSystem === 'beng') || (language === 'ne' && s.numberingSystem === 'latn'))));
}

/** Integer and fraction of a rounded number as parts. */
function plainParts(s, value, places, grouping = s.useGrouping) {
  const [decimal, group, , , , nan] = symbolsOf(s), digits = digitsOf(s.numberingSystem);
  if (value.special === 'nan') return [{ type: 'nan', value: nan }];
  if (value.special) return [{ type: 'infinity', value: '∞' }];
  const { digits: all, point } = value;
  let whole = point > 0 ? all.slice(0, point).padEnd(point, '0') : '', rest = point >= 0 ? all.slice(point) : '0'.repeat(-point) + all;
  whole = whole.padStart(s.minimumIntegerDigits, '0');
  rest = rest.padEnd(places, '0');
  const parts = [], [first, usual, least] = s.data.numbers.grouping, second = usual === 2 && !hasLakhs(s) ? 3 : usual;
  const wanted = grouping !== false && whole.length >= first + (grouping === 'min2' ? 2 : grouping === 'always' ? 1 : least);
  if (wanted) {
    const groups = [];
    let end = whole.length;
    for (let size = first; end > 0; size = second) { groups.unshift(whole.slice(Math.max(end - size, 0), end)); end -= size; }
    groups.forEach((g, i) => { if (i > 0) parts.push({ type: 'group', value: group }); parts.push({ type: 'integer', value: native(g, digits) }); });
  } else parts.push({ type: 'integer', value: native(whole, digits) });
  if (rest !== '') parts.push({ type: 'decimal', value: decimal }, { type: 'fraction', value: native(rest, digits) });
  return parts;
}
const lookup = (text, key) => { const at = `|${text}`.indexOf(`|${key}:`); if (at === -1) return undefined; const from = at + key.length + 1, end = text.indexOf('|', from); return text.slice(from, end === -1 ? undefined : end) || undefined; };
const pick = (forms, category) => (typeof forms === 'string' ? forms : forms[category] ?? forms.other);

/** Puts `middle` where the pattern has {0}; what surrounds it gets `type`, apart from space next to the number. */
function surround(pattern, middle, type) {
  const at = pattern.indexOf('{0}');
  if (at === -1) return [{ type, value: pattern }];
  const before = pattern.slice(0, at), after = pattern.slice(at + 3), out = [];
  if (before !== '') { const [, text, gap] = /^(.*?)(\s*)$/su.exec(before); if (text) out.push({ type, value: text }); if (gap) out.push({ type: 'literal', value: gap }); }
  out.push(...middle);
  if (after !== '') { const [, gap, text] = /^(\s*)(.*)$/su.exec(after); if (gap) out.push({ type: 'literal', value: gap }); if (text) out.push({ type, value: text }); }
  return out;
}
// Amounts of money have short forms only.
const compactTable = (s) => s.data.numbers.compact[s.style === 'currency' ? 'short' : s.compactDisplay];
/** Scales a number for its notation: { value, places, exponent, compact } */
function scale(s, d) {
  if (s.style === 'percent' && d.digits !== '') d = { ...d, point: d.point + 2 };
  if (s.notation === 'standard' || d.special) return { ...roundTo(d, s), exponent: 0 };
  const exponentOf = (point) => { // of a number with so many digits before the point
    const e = point - 1;
    if (s.notation === 'scientific') return e;
    if (s.notation === 'engineering') return Math.floor(e / 3) * 3;
    if (e < 3) return 0;
    const table = compactTable(s), top = Math.min(e, table.length + 2), [digits, forms] = table[top - 3];
    return forms === '{0}' ? 0 : top - digits + 1;
  };
  if (d.digits === '') return { ...roundTo(d, s), exponent: 0 };
  let exponent = exponentOf(d.point), r = roundTo({ ...d, point: d.point - exponent }, s);
  if (r.value.digits !== '') { // rounding may have added a digit
    const again = exponentOf(r.value.point + exponent);
    if (again !== exponent) { exponent = again; r = roundTo({ ...d, point: d.point - exponent }, s); }
  }
  return { ...r, exponent };
}
/** The number itself, with its exponent. */
function numberParts(s, r) {
  const parts = plainParts(s, r.value, r.places);
  if (r.value.special || (s.notation !== 'scientific' && s.notation !== 'engineering')) return parts;
  parts.push({ type: 'exponentSeparator', value: separatorOf(s) });
  if (r.exponent < 0) parts.push(...signParts(symbolsOf(s)[2], 'exponentMinusSign'));
  parts.push({ type: 'exponentInteger', value: native(`${Math.abs(r.exponent)}`, digitsOf(s.numberingSystem)) });
  return parts;
}
/** The word or letter for a compact number's size. */
function compactForm(s, r) {
  if (s.notation !== 'compact' || r.exponent === 0) return undefined;
  const table = compactTable(s), [, forms, exact] = table[Math.min(Math.max(r.value.point - 1 + r.exponent, 3), table.length + 2) - 3];
  return exact !== undefined && r.value.digits === '1' && r.value.point === 1 && r.places === 0 ? { exact, forms } : { forms, pattern: pick(forms, select(s.data.plurals, r.value, r.places)) };
}
function signOf(s, r) {
  const negative = r.value.sign < 0 && r.value.special !== 'nan', isZero = r.value.digits === '' && r.value.special === undefined, nan = r.value.special === 'nan';
  switch (s.signDisplay) {
    case 'never': return 0;
    case 'always': return negative ? -1 : 1;
    case 'exceptZero': return isZero || nan ? 0 : negative ? -1 : 1;
    case 'negative': return negative && !isZero ? -1 : 0;
    default: return negative ? -1 : 0;
  }
}
const marks = /^([\u061c\u200e\u200f]*)(.*?)([\u061c\u200e\u200f]*)$/su;
/** A symbol without the direction marks around it, which are parts of their own. */
function signParts(symbol, type) {
  if (symbol.length === 1) return [{ type, value: symbol }];
  const [, before, text, after] = marks.exec(symbol);
  return [...(before ? [{ type: 'literal', value: before }] : []), { type, value: text }, ...(after ? [{ type: 'literal', value: after }] : [])];
}
/** Reads a pattern such as "-¤0": number, sign and the rest. */
function fill(pattern, sign, number, symbols, special) {
  const out = [];
  let literal = '';
  const flush = () => { if (literal !== '') { out.push({ type: 'literal', value: literal }); literal = ''; } };
  for (const c of pattern) {
    if (c === '0') { flush(); out.push(...number); } else if (c === '-') { flush(); out.push(...(sign > 0 ? signParts(symbols[3], 'plusSign') : signParts(symbols[2], 'minusSign'))); } else if (c === '¤' || c === '%') { flush(); out.push(...special); } else literal += c;
  }
  flush();
  return out;
}
const isLetter = (c) => c !== undefined && !/[\p{S}\p{Z}]/u.test(c);
/** Puts sign, currency, percent sign and size next to a number. */
function dress(s, r, given, sign, category) {
  const { data } = s, symbols = symbolsOf(s), form = compactForm(s, r);
  if (form !== undefined) given = form.exact !== undefined ? [{ type: 'compact', value: form.exact }] : surround(form.pattern, given, 'compact');
  const arabic = s.numberingSystem === 'arab';
  if (s.style === 'percent') return fill((sign === 0 ? data.numbers.percent[0] : data.numbers.percent[1]).replaceAll(arabic ? '\u200e' : '', ''), sign, given, symbols, [{ type: 'percentSign', value: symbols[4] }]);
  if (s.style === 'currency' && s.currencyDisplay !== 'name') {
    const symbol = s.currencyDisplay === 'code' ? s.currency : lookup(data.display.symbols[s.currencyDisplay], s.currency) ?? s.currency;
    // letters keep a distance from digits
    const { money } = data.numbers, accounting = s.currencySign === 'accounting', before = /¤0/.test(money.standard[0]);
    const spaced = (before ? isLetter([...symbol].at(-1)) : isLetter([...symbol][0])) && r.value.special === undefined;
    let [plus, minus] = money[(accounting ? 'accounting' : 'standard') + (spaced ? 'Code' : '')] ?? money.code;
    if (arabic && data.language === 'ar') { plus = money.code[0]; minus = `-${plus}`; }
    if (s.numberingSystem === 'arabext' && data.language === 'fa' && !accounting && !spaced) { plus = plus.replace('\u00a0', ''); minus = minus.replace('\u00a0', ''); }
    return fill(sign > 0 ? (accounting ? `-${plus}` : minus) : sign < 0 ? minus : plus, sign, given, symbols, [{ type: 'currency', value: symbol }]);
  }
  return sign === 0 ? given : [...(sign > 0 ? signParts(symbols[3], 'plusSign') : signParts(symbols[2], 'minusSign')), ...given];
}
/** Puts the name of a unit or currency around a number. */
function wrap(s, parts, category) {
  const { data } = s;
  if (s.style === 'currency' && s.currencyDisplay === 'name') {
    const name = data.display.plural[s.currency], text = (name === undefined ? lookup(data.display.currencies, s.currency) : pick(name, category)) ?? s.currency, out = [];
    for (const [i, piece] of data.display.wide.split('{0}').entries()) {
      if (i > 0) out.push(...parts);
      for (const p of piece.split(/(¤)/)) if (p === '¤') out.push({ type: 'currency', value: text }); else if (p !== '') out.push({ type: 'literal', value: p });
    }
    return out;
  }
  if (s.style !== 'unit') return parts;
  const table = data.numbers.units[s.unitDisplay];
  let pattern = table[s.unit] && pick(table[s.unit], category);
  if (pattern === undefined) {
    const [top, bottom] = s.unit.split('-per-'), first = pick(table[top], category), per = data.numbers.per[s.unitDisplay];
    pattern = per[bottom] !== undefined ? per[bottom].replace('{0}', () => first) : per[''].replace('{0}', () => first).replace('{1}', () => pick(table[bottom], 'one').replace('{0}', '').trim());
  }
  return surround(pattern, parts, 'unit');
}
const categoryFor = (s, r) => (r.value.special ? 'other' : select(s.data.plurals, r.value, r.places, s.notation === 'compact' ? r.exponent : 0));
function partsOf(s, d) {
  const r = scale(s, d), category = categoryFor(s, r);
  return wrap(s, dress(s, r, numberParts(s, r), signOf(s, r), category), category);
}
const join = (parts) => { let out = ''; for (const p of parts) out += p.value; return out; };
const simple = (s) => s.style === 'decimal' && s.notation === 'standard';
/** What the usual kinds of numbers need: texts around them, of positive and of negative ones, separators, and sizes of groups. Undefined for kinds where more depends on the value. */
function simpleForm(s) {
  if (s.notation !== 'standard' || s.numberingSystem !== 'latn' || s.style === 'unit' || (s.style === 'currency' && s.currencyDisplay === 'name') || s.signDisplay !== 'auto'
    || s.rounding !== 'fractionDigits' || s.roundingMode !== 'halfExpand' || s.roundingIncrement !== 1 || s.trailingZeroDisplay !== 'auto' || s.minimumIntegerDigits !== 1) return undefined;
  const around = (value) => { const parts = partsOf(s, toDecimal(value)), first = parts.findIndex((p) => p.type === 'integer'); return [join(parts.slice(0, first)), join(parts.slice(parts.findLastIndex((p) => p.type === 'integer' || p.type === 'fraction') + 1))]; };
  const [decimal, group] = symbolsOf(s), [first, usual, least] = s.data.numbers.grouping;
  return { __proto__: null, plus: around(1), minus: around(-1), decimal, group, first, second: usual === 2 && !hasLakhs(s) ? 3 : usual, from: s.useGrouping === false ? Infinity : first + (s.useGrouping === 'min2' ? 2 : s.useGrouping === 'always' ? 1 : least), least: s.minimumFractionDigits, most: s.maximumFractionDigits, percent: s.style === 'percent' };
}
/** A number that is written without an exponent, or undefined if it is another. */
function formatSimple(form, value) {
  const size = value < 0 ? -value : value;
  if (!(size >= 1e-6 && size < 1e15) && (size !== 0 || Object.is(value, -0))) return undefined;
  const { least, most, first, second, group } = form;
  if (form.percent && size >= 1e13) return undefined;
  let whole = `${size}`, rest = '';
  const dot = whole.indexOf('.');
  if (dot !== -1) {
    rest = whole.slice(dot + 1);
    whole = whole.slice(0, dot);
  }
  if (form.percent && size !== 0) {
    whole += rest.slice(0, 2).padEnd(2, '0');
    rest = rest.slice(2);
    if (size < 1) whole = `${Number(whole)}`;
  }
  if (rest !== '') {
    if (rest.length > most) {
      if (most > 14) return undefined;
      const up = rest.charCodeAt(most) >= 53;
      rest = rest.slice(0, most);
      if (up) {
        const next = `${Number(`1${rest}`) + 1}`; // (all digits are 9 where this begins with 2)
        rest = next.slice(1);
        if (next[0] === '2') whole = `${Number(whole) + 1}`;
      }
      let end = rest.length;
      while (end > least && rest.charCodeAt(end - 1) === 48) end--;
      rest = rest.slice(0, end);
    }
  }
  if (rest.length < least) rest = rest.padEnd(least, '0');
  let end = whole.length;
  if (end >= form.from) {
    let out = '';
    for (let size = first; end > size; size = second) { out = `${group}${whole.slice(end - size, end)}${out}`; end -= size; }
    whole = whole.slice(0, end) + out;
  }
  const [before, after] = value < 0 ? form.minus : form.plus;
  return rest === '' ? `${before}${whole}${after}` : `${before}${whole}${form.decimal}${rest}${after}`;
}
function format(s, value) {
  if (typeof value === 'number') {
    // small whole numbers are what is mostly asked for
    if (s.plain && value >= 0 && value < 1000 && (value | 0) === value && !Object.is(value, -0)) return `${value}`;
    if (s.form === null) s.form = simpleForm(s);
    if (s.form !== undefined) { const text = formatSimple(s.form, value); if (text !== undefined) return text; }
  }
  return join(partsOf(s, toDecimal(value)));
}

const lengthOf = (parts) => [...join(parts)].length;
/** The two numbers of a range, by the names that errors give them. */
function rangeEnds(start, end, first = 'start', last = 'end') {
  if (start === undefined) throw new TypeError(`Invalid ${first} : undefined`);
  if (end === undefined) throw new TypeError(`Invalid ${last} : undefined`);
  const a = toDecimal(start), b = toDecimal(end);
  if (a.special === 'nan') throw new RangeError(`Invalid ${first} : ${last === 'end' ? String(start) : NaN}`);
  if (b.special === 'nan') throw new RangeError(`Invalid ${last} : ${last === 'end' ? String(end) : NaN}`);
  return [a, b];
}
function rangeParts(s, start, end) {
  const [a, b] = rangeEnds(start, end);
  const x = scale(s, a), y = scale(s, b), signs = [signOf(s, x), signOf(s, y)], numbers = [numberParts(s, x), numberParts(s, y)], forms = [x, y].map((r) => compactForm(s, r));
  const mark = (parts, source) => parts.map((p) => (p.source ? p : { ...p, source })), { range } = s.data.numbers, about = s.numberingSystem.startsWith('arab') ? '~{0}' : s.data.numbers.about;
  const same = forms[0]?.pattern === forms[1]?.pattern;
  if (signs[0] === signs[1] && same && join(numbers[0]) === join(numbers[1]) && join(partsOf(s, a)) === join(partsOf(s, b))) {
    const whole = partsOf(s, a);
    if (!whole.some((p) => p.type === 'integer' || p.type === 'infinity')) return mark(whole, 'shared'); // a word says how many
    const at = about.indexOf('{0}'), first = whole.findIndex((p) => p.type !== 'literal'); return at === 0 ? mark(whole, 'shared') : mark([...whole.slice(0, first), { type: 'approximatelySign', value: about.slice(0, at) }, ...whole.slice(first)], 'shared');
  }
  // What stands around both numbers is shown once: names of units always, signs and symbols if they take more than one character.
  const last = categoryFor(s, y), category = rangeCategory(s.locale, categoryFor(s, x), last), core = { type: 'core', value: '' };
  const around = dress(s, x, [core], signs[0], categoryFor(s, x));
  const once = signs[0] === signs[1] && forms[0]?.exact === undefined && same && lengthOf(around) > 1;
  const size = lengthOf(around);
  const wide = !/^\s/.test(range) && ((!once && size > 0) || s.notation === 'scientific' || s.notation === 'engineering') ? ` ${range} ` : range, between = { type: 'literal', value: wide, source: 'shared' };
  let out;
  if (once) out = dress(s, y, [...mark(numbers[0], 'startRange'), between, ...mark(numbers[1], 'endRange')], signs[1], category);
  else out = [...mark(dress(s, x, numbers[0], signs[0], categoryFor(s, x)), 'startRange'), between, ...mark(dress(s, y, numbers[1], signs[1], last), 'endRange')];
  const parts = mark(wrap(s, out, category), 'shared'), at = parts.indexOf(between);
  // text before the sign for the range belongs to it
  if (parts[at - 1]?.type === 'literal') parts.splice(at - 1, 2, { ...between, value: parts[at - 1].value + between.value });
  return parts;
}

const fallbackSymbol = Symbol('IntlLegacyConstructedSymbol');
/** Constructors that also work without `new`, on objects that inherit from them. */
function legacy(self, target, kind, constructor, args) {
  if (target === undefined && self !== undefined && self !== null && Reflect.apply(Object.prototype.isPrototypeOf, constructor.prototype, [self])) {
    Object.defineProperty(self, fallbackSymbol, { __proto__: null, value: new constructor(...args), writable: false, enumerable: false, configurable: false });
    return self;
  }
  return undefined;
}
/** The slots of the object itself, or of the one a legacy constructor left on it. */
function unwrap(value, kind, constructor, method) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return slotsOf(value, kind, method);
  const inner = !kinds.has(value) && Reflect.apply(Object.prototype.isPrototypeOf, constructor.prototype, [value]) ? value[fallbackSymbol] : value, s = kinds.get(inner);
  if (s?.kind !== kind) throw incompatible(`Unwrap${kind}`, kind === 'NumberFormat' ? undefined : value); // (V8 lost it for numbers)
  return s;
}
/** An object for `new target()`, whose realm's prototype is used if target has none. */
const allocate = (target, constructor) => Reflect.construct(Object, [], target ?? constructor);

function NumberFormat(locales = undefined, options = undefined) {
  const self = allocate(new.target, NumberFormat), s = setUp(locales, options);
  s.plain = simple(s) && s.numberingSystem === 'latn' && s.signDisplay === 'auto' && s.minimumIntegerDigits === 1 && s.minimumFractionDigits === 0 && s.rounding === 'fractionDigits' && s.roundingIncrement === 1;
  adopt(self, new.target, NumberFormat, s);
  return legacy(this, new.target, 'NumberFormat', NumberFormat, [locales, options]) ?? self;
}
Object.defineProperty(NumberFormat, 'length', { value: 0 });
Object.defineProperty(NumberFormat, 'prototype', { writable: false });
const own = (value, method) => unwrap(value, 'NumberFormat', NumberFormat, method);
const digitNames = ['minimumIntegerDigits', 'minimumFractionDigits', 'maximumFractionDigits', 'minimumSignificantDigits', 'maximumSignificantDigits'];
/** An object with some of the slots, whatever has been done to Object.prototype. */
function copy(s, names) {
  const out = {};
  for (const n of names) if (s[n] !== undefined) Object.defineProperty(out, n, { __proto__: null, value: s[n], writable: true, enumerable: true, configurable: true });
  return out;
}
define(NumberFormat.prototype, {
  resolvedOptions() {
    return copy(own(this, 'resolvedOptions'), ['locale', 'numberingSystem', 'style', 'currency', 'currencyDisplay', 'currencySign', 'unit', 'unitDisplay', ...digitNames, 'useGrouping', 'notation', 'compactDisplay', 'signDisplay', 'roundingIncrement', 'roundingMode', 'roundingPriority', 'trailingZeroDisplay']);
  },
  formatToParts(value) { return partsOf(slotsOf(this, 'NumberFormat', 'formatToParts'), toDecimal(value)); },
  get format() { const s = own(this, 'get format'); return (s.bound ??= Object.defineProperty((value) => format(s, value), 'name', { value: '' })); },
  formatRange(start, end) { return join(rangeParts(slotsOf(this, 'NumberFormat', 'formatRange'), start, end)); },
  formatRangeToParts(start, end) { return rangeParts(slotsOf(this, 'NumberFormat', 'formatRangeToParts'), start, end); },
  [Symbol.toStringTag]: 'Intl.NumberFormat',
});
define(NumberFormat, { supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf('NumberFormat', locales, options); } });

class PluralRules {
  constructor(locales = undefined, options = undefined) {
    const requested = canonicalizeList(locales, 'Intl.PluralRules'), s = { __proto__: null, kind: 'PluralRules' };
    options = coerceOptions(options);
    getOption(options, 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
    s.type = getOption(options, 'type', 'string', ['cardinal', 'ordinal'], 'cardinal');
    s.notation = getOption(options, 'notation', 'string', ['standard', 'compact', 'scientific', 'engineering'], 'standard');
    s.compactDisplay = getOption(options, 'compactDisplay', 'string', ['short', 'long'], 'short');
    digitOptions(s, options, 0, 3, s.notation, true);
    s.locale = resolveLocale('PluralRules', requested).locale;
    s.data = dataFor(s.locale);
    s.language = s.data.language;
    s.style = 'decimal';
    if (s.notation !== 'compact') s.compactDisplay = undefined;
    // (whole numbers stay as they are)
    s.simple = s.notation === 'standard' && s.rounding === 'fractionDigits' && s.roundingIncrement === 1 && s.minimumFractionDigits === 0;
    adopt(this, new.target, PluralRules, s);
  }
}
function categoryOf(s, d) {
  if (d.special) return 'other';
  const r = scale(s, d);
  return select(s.data.plurals, r.value, r.places, s.notation === 'compact' ? r.exponent : 0, s.type);
}
define(PluralRules.prototype, {
  resolvedOptions() {
    const s = slotsOf(this, 'PluralRules', 'resolvedOptions');
    // (V8 does not tell of fraction digits where there are significant ones)
    const digits = s.maximumSignificantDigits === undefined ? digitNames : digitNames.filter((name) => !name.endsWith('FractionDigits'));
    return { ...copy(s, ['locale', 'type', 'notation', 'compactDisplay', ...digits]), pluralCategories: categories(s.data.plurals, s.type), ...copy(s, ['roundingIncrement', 'roundingMode', 'roundingPriority', 'trailingZeroDisplay']) };
  },
  select(value) {
    const s = slotsOf(this, 'PluralRules', 'select');
    if (s.simple && typeof value === 'number') { const size = value < 0 ? -value : value; if (size < 1e15 && size % 1 === 0) return selectWhole(s.data.plurals, size, s.type); }
    return categoryOf(s, toDecimal(value));
  },
  selectRange(start, end) {
    const s = slotsOf(this, 'PluralRules', 'selectRange');
    const [a, b] = rangeEnds(start, end, 'startRange', 'endRange');
    return rangeCategory(s.locale, categoryOf(s, a), categoryOf(s, b));
  },
  [Symbol.toStringTag]: 'Intl.PluralRules',
});
define(PluralRules, { supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf('PluralRules', locales, options); } });

module.exports = { NumberFormat, PluralRules, setUp, format, formatParts: (s, value) => partsOf(s, toDecimal(value)), join, legacy, unwrap, allocate, fallbackSymbol, copy, pick, lookup, native, symbolsOf, digitOptions, fromNumber, toNumber, supportedUnits: shared.units };
