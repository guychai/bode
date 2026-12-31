'use strict';
// Intl.NumberFormat and Intl.PluralRules, on exact decimal numbers.
const shared = require('internal/intl/shared');
const { append, adopt, kinds, incompatible, slotsOf, define, getOption, numberOption, coerceOptions, optionsObject, canonicalizeList, resolveLocale, dataFor, supportedLocalesOf, isType, isNumberingSystem, digitsOf } = require('internal/intl/locale');
const { rulesOf, select, selectWhole, selectDigits, rangeCategory, categories } = require('internal/intl/plurals'), { chainOf } = require('internal/intl/chains'), numerals = require('internal/intl/numerals');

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

function digitOptions(slots, options, minDefault, maxDefault, notation) {
  const mnid = numberOption(options.minimumIntegerDigits, 1, 21, 1, 'minimumIntegerDigits');
  let mnfd = options.minimumFractionDigits, mxfd = options.maximumFractionDigits, mnsd = options.minimumSignificantDigits, mxsd = options.maximumSignificantDigits;
  slots.minimumIntegerDigits = mnid;
  const increment = numberOption(options.roundingIncrement, 1, 5000, 1, 'roundingIncrement');
  if (![1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000].includes(increment)) throw new RangeError('roundingIncrement value is out of range.');
  const mode = getOption(options, 'roundingMode', 'string', ['ceil', 'floor', 'expand', 'trunc', 'halfCeil', 'halfFloor', 'halfExpand', 'halfTrunc', 'halfEven'], 'halfExpand');
  const priority = getOption(options, 'roundingPriority', 'string', ['auto', 'morePrecision', 'lessPrecision'], 'auto');
  const zeros = getOption(options, 'trailingZeroDisplay', 'string', ['auto', 'stripIfInteger'], 'auto');
  Object.assign(slots, { roundingIncrement: increment, roundingMode: mode, trailingZeroDisplay: zeros });
  const hasSd = mnsd !== undefined || mxsd !== undefined, hasFd = mnfd !== undefined || mxfd !== undefined;
  let needSd = true, needFd = true;
  if (priority === 'auto') { needSd = hasSd; if (needSd || (!hasFd && notation === 'compact')) needFd = false; }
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
  if (zeros === 'stripIfInteger') slots.roundingPriority = 'auto'; // (what V8 tells then, whatever it does)
  if (increment !== 1) {
    if (slots.rounding !== 'fractionDigits') throw new TypeError('RoundingType is not fractionDigits');
    if (slots.maximumFractionDigits !== slots.minimumFractionDigits) throw new RangeError('maximumFractionDigits value is out of range.');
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
  s.data = dataFor(s.dataLocale = r.dataLocale);
  s.look = undefined;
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
  digitOptions(s, options, digits, s.style === 'currency' && s.notation === 'standard' ? digits : s.style === 'percent' ? 0 : 3, s.notation);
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
  // (V8 forgets it then)
  if (s.signDisplay === 'never' && s.style === 'currency') s.currencySign = 'standard';
  return s;
}

// ---- formatting

const native = (text, digits) => (digits === undefined ? text : text.replace(/\d/g, (d) => digits[d]));
const lookup = (text, key) => { const at = `|${text}`.indexOf(`|${key}:`); if (at === -1) return undefined; const from = at + key.length + 1, end = text.indexOf('|', from); return text.slice(from, end === -1 ? undefined : end) || undefined; };
const pick = (forms, category) => (typeof forms === 'string' ? forms : forms[category] ?? forms.other);

/** What does not depend on the number: signs, patterns, groups. */
function lookOf(s) {
  const chain = chainOf(s.dataLocale), digits = s.numberingSystem ?? s.data.numberingSystem, isMoney = s.style === 'currency', named = isMoney && s.currencyDisplay === 'name', isCompact = s.notation === 'compact';
  const isPercent = !isCompact && (s.style === 'percent' || (s.unit === 'percent' && s.unitDisplay !== 'long'));
  const [signs, special] = isMoney ? numerals.signsOfMoney(chain, digits, s.currency) : [numerals.signsOf(chain, digits), undefined];
  const kind = isMoney && !named ? (s.currencySign === 'accounting' ? 'accountingFormat' : 'currencyFormat') : isPercent ? 'percentFormat' : 'decimalFormat';
  const pattern = special === undefined ? numerals.patternOf(chain, digits, kind) : numerals.parse(special);
  const [first, second] = pattern.groups ?? (s.useGrouping === 'always' ? [3, 3] : [0, 0]), least = s.useGrouping === 'always' ? 1 : s.useGrouping === 'min2' || isCompact ? Math.max(numerals.leastOf(chain), 2) : numerals.leastOf(chain);
  const look = {
    chain, digits: digitsOf(digits), signs, pattern, first: s.useGrouping === false ? 0 : first, second, least,
    compact: isCompact ? numerals.compactOf(chain, digits, s.compactDisplay, isMoney && !named ? 'currencyFormat' : 'decimalFormat') : undefined,
    symbol: !isMoney ? undefined : s.currencyDisplay === 'code' ? s.currency : numerals.symbolOf(chain, s.currency, s.currencyDisplay === 'narrowSymbol'),
    outer: named || (!isPercent && (s.style === 'unit' || s.style === 'percent')), plurals: rulesOf(s.dataLocale), affixes: new Map(), outers: new Map(), between: undefined, usual: undefined,
  };
  if (!pattern.empty && isUsual(s)) look.usual = usualOf(s, look);
  return look;
}

const scaled = (s, d) => (s.style === 'percent' && d.digits !== '' ? { ...d, point: d.point + 2 } : d);
/** Scales a number for its notation and rounds it: { value, places, exponent } */
function scale(s, d) {
  d = scaled(s, d);
  if (s.notation === 'standard' || d.special || d.digits === '') return { ...roundTo(d, s), exponent: 0 };
  const table = s.notation === 'compact' ? (s.look ??= lookOf(s)).compact : undefined;
  const move = (place) => (table !== undefined ? numerals.moveOf(table, place) : s.notation === 'scientific' ? -place : -Math.floor(place / 3) * 3);
  const first = move(d.point - 1), r = roundTo({ ...d, point: d.point + first }, s);
  // rounding may have added a digit
  if (r.value.digits === '' || r.value.point === d.point + first) return { ...r, exponent: -first };
  const again = move(d.point);
  return again === first ? { ...r, exponent: -first } : { ...roundTo({ ...r.value, point: r.value.point + again - first }, s), exponent: -again };
}
/** The number itself, with its exponent, as parts. */
function numberParts(s, r) {
  const { signs, digits, first, second, least } = s.look, { value } = r;
  if (value.special === 'nan') return [{ type: 'nan', value: signs[numerals.NAN] }];
  // (V8 knows it by this sign, not by the word that Dzongkha has for it)
  if (value.special) return [{ type: signs[numerals.INFINITE] === '∞' ? 'infinity' : 'integer', value: signs[numerals.INFINITE] }];
  const { digits: all, point } = value, parts = [];
  let whole = point > 0 ? all.slice(0, point).padEnd(point, '0') : '', rest = point >= 0 ? all.slice(point) : '0'.repeat(-point) + all;
  whole = whole.padStart(s.minimumIntegerDigits, '0');
  rest = rest.padEnd(r.places, '0');
  let from = 0;
  if (first !== 0 && whole.length >= first + least) {
    const ahead = whole.length - first;
    for (let end = ahead % second || second; end <= ahead; from = end, end += second) { append(parts, { type: 'integer', value: native(whole.slice(from, end), digits) }); append(parts, { type: 'group', value: signs[numerals.GROUP] }); }
  }
  append(parts, { type: 'integer', value: native(from === 0 ? whole : whole.slice(from), digits) });
  if (rest !== '') { append(parts, { type: 'decimal', value: signs[numerals.DECIMAL] }); append(parts, { type: 'fraction', value: native(rest, digits) }); }
  if (s.notation === 'scientific' || s.notation === 'engineering') {
    append(parts, { type: 'exponentSeparator', value: signs[numerals.EXPONENT] });
    if (r.exponent < 0) append(parts, { type: 'exponentMinusSign', value: signs[numerals.MINUS] });
    append(parts, { type: 'exponentInteger', value: native(`${Math.abs(r.exponent)}`, digits) });
  }
  return parts;
}
/** -1 for a minus, 1 for a plus, 0 for no sign. */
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
const isSign = (p) => p.type === '-', NEAR = /^[^\p{S}\p{Z}]$/u, join = (parts) => { let out = ''; for (const p of parts) out += p.value; return out; };
/**
 * What stands around a number: sign, currency, percent sign, size: { before, after: parts, left, right: the same as texts, gap: whether letters of a currency
 * need [before, after] the number a distance from digits, alone: whether it stands for the number }. `about` puts the sign for "approximately" there.
 */
function affixOf(s, r, sign, about = false) {
  const { look } = s;
  let form;
  if (look.compact !== undefined) {
    const { value } = r, place = value.digits === '' ? r.exponent : value.point - 1 + r.exponent;
    form = numerals.formOf(look.compact, place, select(look.plurals, value, r.places), value.special ? undefined : value.digits === '' ? '0' : value.digits === '1' && value.point === 1 && value.sign > 0 ? '1' : undefined);
  }
  return affixFor(s, sign, about, form);
}
/** The same, if the pattern for the size of a compact number is known, or undefined if it has none. */
function affixFor(s, sign, about, form) {
  const { look } = s;
  const key = `${sign}${about ? '~' : ''}${form ?? ''}`;
  let affix = look.affixes.get(key);
  if (affix !== undefined) return affix;
  const pattern = form === undefined ? look.pattern : numerals.parse(form), { plain, negative } = pattern, plus = sign > 0 && !plain.slice(0, 2).some((side) => side.some((p) => p.type === '+'));
  const other = negative !== undefined && (sign < 0 || ((plus || about) && negative.slice(0, 2).some((side) => side.some(isSign)))), text = `${about ? '~' : ''}${plus ? '+' : about && sign >= 0 ? '' : '-'}`;
  const signed = [...text].map((type) => ({ type, value: undefined })), literal = form === undefined ? 'literal' : 'compact';
  const [before, after] = (other ? negative : plain).map((side, i) => (i > 1 ? undefined : (i === 0 && !other && (sign < 0 || plus || about) ? [...signed, ...side] : side.flatMap((p) => (isSign(p) ? signed : p))).map(({ type, value }) => {
    switch (type) {
      case '-': return { type: 'minusSign', value: look.signs[numerals.MINUS] };
      case '+': return { type: 'plusSign', value: look.signs[numerals.PLUS] };
      case '~': return { type: 'approximatelySign', value: look.signs[numerals.ABOUT] };
      case '%': return { type: s.style === 'unit' ? 'unit' : 'percentSign', value: look.signs[numerals.PERCENT] };
      case '¤': return { type: 'currency', value: look.symbol };
      default: return { type: literal, value };
    }
  })));
  const near = (p, at) => p?.type === 'currency' && NEAR.test([...p.value].at(at));
  affix = { before, after, left: join(before), right: join(after), gap: [near(before.at(-1), -1), near(after[0], 0)], alone: pattern.empty, sides: undefined };
  if (look.affixes.size > 100) look.affixes.clear();
  look.affixes.set(key, affix);
  return affix;
}
/** The name of a unit or currency around a number, as such an affix; undefined without one. */
function outerOf(s, category) {
  const { look } = s;
  if (!look.outer) return undefined;
  let outer = look.outers.get(category);
  if (outer !== undefined) return outer;
  const { data } = s, isMoney = s.style === 'currency', type = isMoney ? 'currency' : 'unit';
  let pattern;
  if (isMoney) {
    const name = data.display.plural[s.currency];
    pattern = numerals.wideOf(look.chain, category).replace('{1}', () => (name === undefined ? lookup(data.display.currencies, s.currency) : pick(name, category)) ?? s.currency);
  } else {
    const unit = s.unit ?? 'percent', display = s.unitDisplay ?? 'short', table = data.numbers.units[display];
    pattern = unit === 'percent' && display !== 'long' ? numerals.percentOf(look.chain, display, category) : table[unit] && pick(table[unit], category);
    if (pattern === undefined) {
      const [top, bottom] = unit.split('-per-'), first = pick(table[top], category), per = data.numbers.per[display];
      pattern = per[bottom] !== undefined ? per[bottom].replace('{0}', () => first) : per[''].replace('{0}', () => first).replace('{1}', () => pick(table[bottom], 'one').replace('{0}', '').trim());
    }
  }
  const at = pattern.indexOf('{0}'), left = at === -1 ? pattern : pattern.slice(0, at), right = at === -1 ? '' : pattern.slice(at + 3);
  outer = { before: left === '' ? [] : [{ type, value: left }], after: right === '' ? [] : [{ type, value: right }], left, right, gap: [false, false], alone: at === -1 };
  look.outers.set(category, outer);
  return outer;
}
const GAPS = /[\t-\r \x85\u200e\u200f\u2028\u2029]/, GAP = { type: 'literal', value: '\u00a0' }, isDigit = (c) => /^\p{Nd}$/u.test(c);
/** Puts an affix around parts. */
function around(affix, parts) {
  if (affix === undefined) return parts;
  const { before, after, gap } = affix;
  if (affix.alone) return [...before, ...after];
  return [...before, ...(gap[0] && isDigit([...parts[0].value][0]) ? [GAP] : []), ...parts, ...(gap[1] && isDigit([...parts.at(-1).value].at(-1)) ? [GAP] : []), ...after];
}
const HIDDEN = /[\p{Zs}\t\p{Bidi_Control}\p{Variation_Selector}]/u, ENDS = /^([\p{Zs}\t\p{Bidi_Control}\p{Variation_Selector}]*)(.*?)([\p{Zs}\t\p{Bidi_Control}\p{Variation_Selector}]*)$/su;
/** Parts as a program gets them: neighbours of a type are one, and space and marks at the ends of all but separators of groups are literals. */
function tidy(parts) {
  const out = [];
  let last;
  const add = (type, value) => { if (value === '') return; if (last !== undefined && last.type === type) last.value += value; else append(out, last = { type, value }); };
  for (let i = 0; i < parts.length; i++) {
    const { type } = parts[i];
    let { value } = parts[i];
    while (parts[i + 1]?.type === type) value += parts[++i].value;
    if (type === 'literal' || type === 'group' || !HIDDEN.test(value)) { add(type, value); continue; }
    const [, before, text, after] = ENDS.exec(value);
    add('literal', before); add(type, text); add('literal', after);
  }
  return out;
}
/** The category for the name of a unit. ICU chooses it before it makes a number short: 9,999.5 is not yet 10 thousand then. */
function categoryFor(s, r, d) {
  if (r.value.special) return 'other';
  if (s.notation !== 'compact') return select(s.look.plurals, r.value, r.places, r.exponent);
  const { value, places } = roundTo(scaled(s, d), s);
  return select(s.look.plurals, value, places);
}
/** Parts before they are made tidy; their texts are what format() gives. */
function rawParts(s, d) {
  s.look ??= lookOf(s);
  const r = scale(s, d), parts = around(affixOf(s, r, signOf(s, r)), numberParts(s, r));
  return s.look.outer ? around(outerOf(s, categoryFor(s, r, d)), parts) : parts;
}
const partsOf = (s, d) => tidy(rawParts(s, d));
const simple = (s) => s.style === 'decimal' && s.notation === 'standard';
function format(s, value) {
  if (typeof value === 'number') {
    // small whole numbers are what is mostly asked for
    if (s.plain && value >= 0 && value < 1000 && (value | 0) === value && !Object.is(value, -0)) return `${value}`;
    if ((s.look ??= lookOf(s)).usual !== undefined && value > -1e15 && value < 1e15) return usual(s, value) ?? join(rawParts(s, toDecimal(value)));
  }
  return join(rawParts(s, toDecimal(value)));
}
/** Whether `usual` knows the way that a format wants its numbers. */
function isUsual(s) {
  if (s.signDisplay !== 'auto' || s.roundingIncrement !== 1 || s.trailingZeroDisplay !== 'auto' || s.minimumIntegerDigits !== 1) return false;
  if (s.notation === 'standard') return s.rounding === 'fractionDigits' && s.maximumFractionDigits < 15;
  // (two digits, or all of a whole number: what a program gets that asks for nothing else)
  return s.notation === 'compact' && s.rounding === 'morePrecision' && s.maximumFractionDigits === 0 && s.minimumSignificantDigits === 1 && s.maximumSignificantDigits === 2 && (s.style === 'decimal' || (s.style === 'currency' && s.currencyDisplay !== 'name'));
}
/** What `usual` needs for each number, and `special` for those kinds that need more: percentages, compact numbers, units and names of currencies. */
function usualOf(s, look) {
  const { signs, digits, first, second, least, compact, outer } = look;
  return { __proto__: null, digits, decimal: signs[numerals.DECIMAL], group: signs[numerals.GROUP], first, second, from: first === 0 ? Infinity : first + least, least: compact === undefined ? s.minimumFractionDigits : 0, most: s.maximumFractionDigits,
    cuts: s.roundingMode === 'halfExpand', special: s.style === 'percent' || compact !== undefined || outer, plus: undefined, minus: undefined };
}
/** The text for a number below 10^15, without the parts; undefined if it is to be made of these. */
function usual(s, value) {
  const form = s.look.usual, size = value < 0 ? -value : value;
  if (size < 1e-6 && (size !== 0 || Object.is(value, -0))) return undefined; // (these have an exponent, or a sign that does not show)
  const { least, most } = form;
  let whole = `${size}`, rest = '';
  const dot = whole.indexOf('.');
  if (dot !== -1) { rest = whole.slice(dot + 1); whole = whole.slice(0, dot); }
  if (form.special) return special(s, form, value < 0, size, whole, rest);
  if (rest.length > most) {
    if (!form.cuts) return undefined;
    if (rest.charCodeAt(most) >= 53) {
      // one more in the last place that stays; a 1 before the digits keeps their zeros
      const sum = `${Number(`1${rest.slice(0, most)}`) + 1}`;
      if (sum.charCodeAt(0) === 50) whole = `${Number(whole) + 1}`;
      rest = sum.slice(1);
    } else rest = rest.slice(0, most);
    rest = withoutZeros(rest);
  }
  if (rest.length < least) rest = rest.padEnd(least, '0');
  const [left, right] = value < 0 ? form.minus ??= sidesOf(affixOf(s, undefined, -1), form.digits) : form.plus ??= sidesOf(affixOf(s, undefined, 0), form.digits);
  return rest === '' && form.digits === undefined ? `${left}${grouped(form, whole)}${right}` : `${left}${written(form, whole, rest)}${right}`;
}
function withoutZeros(rest) {
  let end = rest.length;
  while (end > 0 && rest.charCodeAt(end - 1) === 48) end--;
  return end === rest.length ? rest : rest.slice(0, end);
}
function grouped(form, whole) {
  if (whole.length < form.from) return whole;
  const { group, second } = form;
  let end = whole.length - form.first, out = `${group}${whole.slice(end)}`;
  for (; end > second; end -= second) out = `${group}${whole.slice(end - second, end)}${out}`;
  return `${whole.slice(0, end)}${out}`;
}
/** Digits as a language writes them. (Its separators have none in them.) */
function written(form, whole, rest) {
  const { digits } = form;
  whole = grouped(form, whole);
  return digits === undefined ? `${whole}${form.decimal}${rest}` : rest === '' ? native(whole, digits) : `${native(whole, digits)}${form.decimal}${native(rest, digits)}`;
}
/** The same for a percentage, a compact number, a unit or a currency by its name. */
function special(s, form, negative, size, whole, rest) {
  const { look } = s, { compact } = look;
  let { most } = form, moved = 0;
  if (s.style === 'percent' && size !== 0) {
    if (size >= 1e13) return undefined;
    whole += rest.slice(0, 2).padEnd(2, '0');
    rest = rest.slice(2);
    if (size < 1) whole = `${Number(whole)}`;
  }
  if (compact !== undefined && size !== 0) {
    if (size < 1) return undefined;
    moved = -numerals.moveOf(compact, whole.length - 1);
    if (moved !== 0) { rest = whole.slice(-moved) + rest; whole = whole.slice(0, -moved); }
    most = whole.length === 1 ? 1 : 0;
  }
  if (rest.length > most) {
    if (!form.cuts) return undefined;
    if (rest.charCodeAt(most) >= 53) {
      const sum = `${Number(`1${rest.slice(0, most)}`) + 1}`, { length } = whole;
      if (sum.charCodeAt(0) === 50) whole = `${Number(whole) + 1}`;
      if (compact !== undefined && whole.length !== length) return undefined; // (this may be another size)
      rest = sum.slice(1);
    } else rest = rest.slice(0, most);
  }
  rest = withoutZeros(rest).padEnd(form.least, '0');
  const text = rest === '' && form.digits === undefined ? grouped(form, whole) : written(form, whole, rest);
  let left, right;
  const category = compact === undefined && !look.outer ? undefined : rest === '' ? selectWhole(look.plurals, Number(whole)) : selectDigits(look.plurals, whole, rest);
  if (compact !== undefined) {
    const affix = affixFor(s, negative ? -1 : 0, false, numerals.formOf(compact, whole.length - 1 + moved, category, rest === '' && (whole === '0' || (whole === '1' && !negative)) ? whole : undefined));
    if (affix.alone) return affix.left + affix.right;
    [left, right] = affix.sides ??= sidesOf(affix, form.digits);
  } else [left, right] = negative ? form.minus ??= sidesOf(affixOf(s, undefined, -1), form.digits) : form.plus ??= sidesOf(affixOf(s, undefined, 0), form.digits);
  if (!look.outer) return `${left}${text}${right}`;
  const outer = outerOf(s, category);
  return outer.alone ? outer.left + outer.right : `${outer.left}${left}${text}${right}${outer.right}`;
}
const sidesOf = ({ left, right, gap }, digits) => { const apart = digits === undefined || isDigit(digits[0]) ? GAP.value : ''; return [gap[0] ? left + apart : left, gap[1] ? apart + right : right]; }; // (Han digits are letters)

/** The two numbers of a range, by the names that errors give them. */
function rangeEnds(start, end, first = 'start', last = 'end') {
  if (start === undefined) throw new TypeError(`Invalid ${first} : undefined`);
  if (end === undefined) throw new TypeError(`Invalid ${last} : undefined`);
  const a = toDecimal(start), b = toDecimal(end);
  if (a.special === 'nan') throw new RangeError(`Invalid ${first} : ${last === 'end' ? String(start) : NaN}`);
  if (b.special === 'nan') throw new RangeError(`Invalid ${last} : ${last === 'end' ? String(end) : NaN}`);
  return [a, b];
}
const isSame = (a, b) => a.left === b.left && a.right === b.right && a.alone === b.alone && a.before.length === b.before.length && a.before.every((p, i) => p.type === b.before[i].type && p.value === b.before[i].value) && a.after.length === b.after.length && a.after.every((p, i) => p.type === b.after[i].type && p.value === b.after[i].value);
/** A range: [parts, and where in the text the first number begins and ends, and the second one]. What stands around both numbers is there once if it is the same and more than one character. */
function rangeOf(s, start, end) {
  const [a, b] = rangeEnds(start, end), look = (s.look ??= lookOf(s)), x = scale(s, a), y = scale(s, b), affix = affixOf(s, x, signOf(s, x)), affixOfLast = affixOf(s, y, signOf(s, y)), same = isSame(affix, affixOfLast);
  const powers = s.notation === 'scientific' || s.notation === 'engineering', v = x.value, w = y.value;
  if (same && v.digits === w.digits && v.point === w.point && v.special === w.special && x.exponent === y.exponent && (v.sign === w.sign || (!v.special && a.digits === '' && b.digits === '' && typeof start === 'number' && typeof end === 'number'))) return [around(outerOf(s, categoryFor(s, x, a)), around(affixOf(s, x, signOf(s, x), true), numberParts(s, x))), 0, 0, 0, 0];
  const once = same && [...affix.left + affix.right].length > 1, outer = outerOf(s, look.outer ? rangeCategory(s.locale, categoryFor(s, x, a), categoryFor(s, y, b)) : '');
  let first = numberParts(s, x), second = numberParts(s, y), between = (look.between ??= numerals.betweenOf(look.chain, s.numberingSystem));
  if (!once) { first = around(affix, first); second = around(affixOfLast, second); }
  if ((!once && affix.left + affix.right !== '') || (powers && !v.special)) between = `${GAPS.test(between[0]) ? '' : ' '}${between}${GAPS.test(between.at(-1)) ? '' : ' '}`;
  let parts = [...first, { type: 'literal', value: between }, ...second];
  if (once) parts = around(affix, parts);
  // (what a unit has before the numbers follows the sign that both share, though it is ahead of the sign of a single number)
  const at = once && outer?.alone === false ? parts.indexOf(first[0]) : 0;
  parts = at > 0 ? [...parts.slice(0, at), ...outer.before, ...parts.slice(at), ...outer.after] : around(outer, parts);
  // (as in ICU, a space that keeps a currency from the number does not count)
  const from = (once ? affix.left.length : 0) + (outer?.left.length ?? 0), to = from + join(first).length, next = to + between.length;
  return [parts, from, to, next, next + join(second).length];
}
function rangeParts(s, start, end) {
  const [raw, from, to, next, last] = rangeOf(s, start, end), parts = tidy(raw);
  let at = 0;
  for (const p of parts) {
    const stop = at + p.value.length;
    p.source = at >= from && stop <= to ? 'startRange' : at >= next && stop <= last ? 'endRange' : 'shared';
    at = stop;
  }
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
  // (Toki Pona groups digits by twos)
  s.plain = simple(s) && s.data.language !== 'tok' && s.numberingSystem === 'latn' && s.signDisplay === 'auto' && s.minimumIntegerDigits === 1 && s.minimumFractionDigits === 0 && s.rounding === 'fractionDigits' && s.roundingIncrement === 1;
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
  formatRange(start, end) { return join(rangeOf(slotsOf(this, 'NumberFormat', 'formatRange'), start, end)[0]); },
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
    digitOptions(s, options, 0, 3, s.notation);
    const r = resolveLocale('PluralRules', requested);
    s.locale = r.locale;
    s.data = dataFor(s.dataLocale = r.dataLocale);
    s.language = s.data.language;
    s.style = 'decimal';
    if (s.notation !== 'compact') s.compactDisplay = undefined;
    s.plurals = rulesOf(s.dataLocale, s.type);
    // (whole numbers stay as they are)
    s.simple = s.notation === 'standard' && s.rounding === 'fractionDigits' && s.roundingIncrement === 1 && s.minimumFractionDigits === 0;
    adopt(this, new.target, PluralRules, s);
  }
}
function categoryOf(s, d) {
  if (d.special) return 'other';
  const r = scale(s, d);
  return select(s.plurals, r.value, r.places, r.exponent);
}
define(PluralRules.prototype, {
  resolvedOptions() {
    const s = slotsOf(this, 'PluralRules', 'resolvedOptions');
    // (V8 does not tell the fraction digits beside the significant ones, though it counts them)
    return { ...copy(s, ['locale', 'type', 'notation', 'compactDisplay', ...digitNames.filter((n) => s.minimumSignificantDigits === undefined || !n.includes('Fraction'))]), pluralCategories: categories(s.dataLocale, s.type), ...copy(s, ['roundingIncrement', 'roundingMode', 'roundingPriority', 'trailingZeroDisplay']) };
  },
  select(value) {
    const s = slotsOf(this, 'PluralRules', 'select');
    // (STANDARD: BigInts and decimals as texts count to their last digit, where V8 refuses BigInts and makes doubles of texts)
    if (s.simple && typeof value === 'number') { const size = value < 0 ? -value : value; if (size < 1e15 && size % 1 === 0) return selectWhole(s.plurals, size); }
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

module.exports = { NumberFormat, PluralRules, setUp, format, formatParts: (s, value) => partsOf(s, toDecimal(value)), join, legacy, unwrap, allocate, fallbackSymbol, scale, copy, pick, lookup, native, digitOptions, fromNumber, toNumber, supportedUnits: shared.units };
