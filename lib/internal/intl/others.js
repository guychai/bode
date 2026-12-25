'use strict';
// Intl.ListFormat, RelativeTimeFormat, DisplayNames and DurationFormat.
const { adopt, kinds, slotsOf, define, getOption, numberOption, optionsObject, coerceOptions, canonicalizeList, resolveLocale, dataFor, supportedLocalesOf, isType, isNumberingSystem, canonicalize, title } = require('internal/intl/locale');
const numbers = require('internal/intl/number');
const { select } = require('internal/intl/plurals');
const { join, pick, lookup, fromNumber } = numbers;

const matcher = (options) => getOption(options, 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
const statics = { supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf(locales, options); } };
/** Fills {0} of a pattern with parts; the rest is literal. */
function around(pattern, parts, more) {
  const at = pattern.indexOf('{0}');
  if (at === -1) return [{ type: 'literal', value: pattern }];
  const out = [];
  if (at > 0) out.push({ type: 'literal', value: pattern.slice(0, at) });
  out.push(...parts.map((p) => ({ ...p, ...more })));
  if (at + 3 < pattern.length) out.push({ type: 'literal', value: pattern.slice(at + 3) });
  return out;
}

// ---- ListFormat

function stringList(iterable) {
  if (iterable === undefined) return [];
  const out = [];
  for (const item of iterable) { if (typeof item !== 'string') throw new TypeError('Iterable yielded a non-String value'); out.push(item); }
  return out;
}
/** Joins lists of parts the way a language joins items. */
function joinList(data, key, items) {
  const [pair, start, middle, end] = data.lists[key], out = [], n = items.length;
  for (const [i, item] of items.entries()) {
    if (i > 0) {
      let between = n === 2 ? pair : i === 1 ? start : i === n - 1 ? end : middle;
      if (data.language === 'es') { // y becomes e before the sound of i, o becomes u before that of o
        const next = join(item);
        if (/^(?:i|hi(?![ae]))/i.test(next)) between = between.replace(/ y $/, ' e '); else if (/^(?:o|ho|8|11(?!\d))/i.test(next)) between = between.replace(/ o $/, ' u ');
      }
      if (between !== '') out.push({ type: 'literal', value: between });
    }
    out.push(...item);
  }
  return out;
}
class ListFormat {
  constructor(locales = undefined, options = undefined) {
    const s = { __proto__: null, kind: 'ListFormat' }, requested = canonicalizeList(locales);
    options = optionsObject(options);
    matcher(options);
    const r = resolveLocale(requested);
    s.locale = r.locale; s.data = dataFor(r.dataLocale);
    s.type = getOption(options, 'type', 'string', ['conjunction', 'disjunction', 'unit'], 'conjunction');
    s.style = getOption(options, 'style', 'string', ['long', 'short', 'narrow'], 'long');
    adopt(this, new.target, ListFormat, s);
  }
}
const listParts = (s, list) => joinList(s.data, `${s.type} ${s.style}`, stringList(list).map((value) => [{ type: 'element', value }]));
define(ListFormat.prototype, {
  resolvedOptions() { const { locale, type, style } = slotsOf(this, 'ListFormat', 'resolvedOptions'); return { locale, type, style }; },
  format(list) { return join(listParts(slotsOf(this, 'ListFormat', 'format'), list)); },
  formatToParts(list) { return listParts(slotsOf(this, 'ListFormat', 'formatToParts'), list); },
  [Symbol.toStringTag]: 'Intl.ListFormat',
});
define(ListFormat, statics);

// ---- RelativeTimeFormat

const relativeUnits = ['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'];
class RelativeTimeFormat {
  constructor(locales = undefined, options = undefined) {
    const s = { __proto__: null, kind: 'RelativeTimeFormat' }, requested = canonicalizeList(locales);
    options = coerceOptions(options);
    matcher(options);
    const nu = getOption(options, 'numberingSystem', 'string');
    if (nu !== undefined && !isType(nu)) throw new RangeError(`Invalid numberingSystem : ${nu}`);
    const r = resolveLocale(requested, { nu }, { nu: isNumberingSystem });
    s.locale = r.locale; s.data = dataFor(r.dataLocale); s.numberingSystem = r.nu ?? s.data.numberingSystem;
    s.style = getOption(options, 'style', 'string', ['long', 'short', 'narrow'], 'long');
    s.numeric = getOption(options, 'numeric', 'string', ['always', 'auto'], 'always');
    s.number = numbers.setUp(r.dataLocale, { __proto__: null, numberingSystem: s.numberingSystem });
    adopt(this, new.target, RelativeTimeFormat, s);
  }
}
function relativeParts(s, value, unit) {
  value = Number(value);
  unit = `${unit}`.replace(/s$/, '');
  if (!relativeUnits.includes(unit)) throw new RangeError(`Invalid unit argument for ${'format'}() '${unit}'`);
  if (!Number.isFinite(value)) throw new RangeError('Invalid time value');
  const [past, future, words] = s.data.relative[s.style][unit];
  if (s.numeric === 'auto') { const word = words[Object.is(value, -0) ? 0 : value]; if (word !== undefined) return [{ type: 'literal', value: word }]; }
  const parts = numbers.formatParts(s.number, Math.abs(value)), fraction = parts.find((p) => p.type === 'fraction');
  return around(pick(value < 0 || Object.is(value, -0) ? past : future, select(s.data.plurals, fromNumber(fraction ? Number(Math.abs(value).toFixed(3)) : Math.round(Math.abs(value))), 0)), parts, { unit });
}
define(RelativeTimeFormat.prototype, {
  resolvedOptions() { const { locale, style, numeric, numberingSystem } = slotsOf(this, 'RelativeTimeFormat', 'resolvedOptions'); return { locale, style, numeric, numberingSystem }; },
  format(value, unit) { return join(relativeParts(slotsOf(this, 'RelativeTimeFormat', 'format'), value, unit)); },
  formatToParts(value, unit) { return relativeParts(slotsOf(this, 'RelativeTimeFormat', 'formatToParts'), value, unit); },
  [Symbol.toStringTag]: 'Intl.RelativeTimeFormat',
});
define(RelativeTimeFormat, statics);

// ---- DisplayNames

class DisplayNames {
  constructor(locales, options) {
    const s = { __proto__: null, kind: 'DisplayNames' }, requested = canonicalizeList(locales);
    if (options === undefined || options === null || (typeof options !== 'object' && typeof options !== 'function')) throw new TypeError(options === undefined ? 'Required option "type" must not be undefined' : 'Incorrect options information provided');
    matcher(options);
    const r = resolveLocale(requested);
    s.locale = r.locale; s.data = dataFor(r.dataLocale);
    s.style = getOption(options, 'style', 'string', ['narrow', 'short', 'long'], 'long');
    s.type = getOption(options, 'type', 'string', ['language', 'region', 'script', 'currency', 'calendar', 'dateTimeField']);
    if (s.type === undefined) throw new TypeError('Required option "type" must not be undefined');
    s.fallback = getOption(options, 'fallback', 'string', ['code', 'none'], 'code');
    const display = getOption(options, 'languageDisplay', 'string', ['dialect', 'standard'], 'dialect');
    if (s.type === 'language') s.languageDisplay = display;
    adopt(this, new.target, DisplayNames, s);
  }
}
const invalid = () => new RangeError('invalid_argument');
function languageName(s, code) {
  if (!/^[a-z]{2,8}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?(?:-(?:[a-z\d]{5,8}|\d[a-z\d]{3}))*$/i.test(code) || /^[a-z]{4}(?:-|$)/i.test(code)) throw invalid();
  const { display } = s.data, tag = canonicalize(code), parts = tag.split('-'), short = s.style !== 'long', region = (p) => (short ? lookup(display.shortRegions, p) : undefined) ?? lookup(display.regions, p);
  const known = (t) => (s.languageDisplay === 'standard' && t.includes('-') ? undefined : (short ? lookup(display.shortLanguages, t) : undefined) ?? lookup(display.languages, t));
  for (let n = parts.length; n > 0; n--) {
    if (n > 1 && n < parts.length && parts[n].length < 4) continue; // a language with a script and a region
    const name = known(parts.slice(0, n).join('-')) ?? (n === parts.length ? undefined : n === 1 ? parts[0] : undefined);
    if (name === undefined) continue;
    if (n === 1 && lookup(display.languages, parts[0]) === undefined) return undefined;
    const rest = parts.slice(n).map((p) => (p.length === 4 && /^[A-Z]/.test(p) ? lookup(display.scripts, p) : /^(?:[A-Z]{2}|\d{3})$/.test(p) ? region(p) : p.toUpperCase()) ?? p), [open, between, close] = display.compose;
    return rest.length === 0 ? name : `${name}${open}${rest.join(between)}${close}`;
  }
  return undefined;
}
function nameOf(s, code) {
  const { display } = s.data, short = s.style !== 'long';
  switch (s.type) {
    case 'language': return [languageName(s, code), /^[a-z]/i.test(code) ? canonicalize(code) : code];
    case 'region': if (!/^(?:[a-z]{2}|\d{3})$/i.test(code)) throw invalid(); code = code.toUpperCase(); return [(short ? lookup(display.shortRegions, code) : undefined) ?? lookup(display.regions, code), code];
    case 'script': if (!/^[a-z]{4}$/i.test(code)) throw invalid(); code = title(code.toLowerCase()); return [lookup(display.scripts, code), code];
    case 'currency': if (!/^[a-z]{3}$/i.test(code)) throw invalid(); code = code.toUpperCase(); return [lookup(display.currencies, code), code]; // the same for all styles, as in Node.js
    case 'calendar': if (!isType(code)) throw invalid(); code = code.toLowerCase(); return [lookup(display.calendars, code), code];
    default: if (!Object.hasOwn(display.fields.long, code)) throw invalid(); return [display.fields[s.style][code], code];
  }
}
define(DisplayNames.prototype, {
  of(code) {
    const s = slotsOf(this, 'DisplayNames', 'of'), [name, tag] = nameOf(s, `${code}`);
    return name ?? (s.fallback === 'none' ? undefined : tag);
  },
  resolvedOptions() { const s = slotsOf(this, 'DisplayNames', 'resolvedOptions'), out = { locale: s.locale, style: s.style, type: s.type, fallback: s.fallback }; if (s.languageDisplay) out.languageDisplay = s.languageDisplay; return out; },
  [Symbol.toStringTag]: 'Intl.DisplayNames',
});
define(DisplayNames, statics);

// ---- DurationFormat

const durationUnits = ['years', 'months', 'weeks', 'days', 'hours', 'minutes', 'seconds', 'milliseconds', 'microseconds', 'nanoseconds'];
const small = new Set(['milliseconds', 'microseconds', 'nanoseconds']), clock = new Set(['hours', 'minutes', 'seconds']);
class DurationFormat {
  constructor(locales = undefined, options = undefined) {
    const s = { __proto__: null, kind: 'DurationFormat', units: { __proto__: null } }, requested = canonicalizeList(locales);
    options = optionsObject(options);
    matcher(options);
    const nu = getOption(options, 'numberingSystem', 'string');
    if (nu !== undefined && !isType(nu)) throw new RangeError(`Invalid numberingSystem : ${nu}`);
    const r = resolveLocale(requested, { nu }, { nu: isNumberingSystem });
    s.locale = r.locale; s.data = dataFor(r.dataLocale); s.dataLocale = r.dataLocale; s.numberingSystem = r.nu ?? s.data.numberingSystem;
    s.style = getOption(options, 'style', 'string', ['long', 'short', 'narrow', 'digital'], 'short');
    let before = '';
    for (const unit of durationUnits) {
      const styles = small.has(unit) ? ['long', 'short', 'narrow', 'numeric'] : clock.has(unit) ? ['long', 'short', 'narrow', 'numeric', '2-digit'] : ['long', 'short', 'narrow'];
      let style = getOption(options, unit, 'string', styles), shown = 'always';
      const joined = before === 'fractional' || before === 'numeric' || before === '2-digit';
      if (style === undefined) {
        if (s.style === 'digital') { if (!clock.has(unit)) shown = 'auto'; style = clock.has(unit) || small.has(unit) ? 'numeric' : 'short'; } else if (joined) { if (unit !== 'minutes' && unit !== 'seconds') shown = 'auto'; style = 'numeric'; } else { shown = 'auto'; style = s.style; }
      }
      if (style === 'numeric' && small.has(unit)) { style = 'fractional'; shown = 'auto'; }
      const display = getOption(options, `${unit}Display`, 'string', ['auto', 'always'], shown);
      if ((display === 'always' && style === 'fractional') || (before === 'fractional' && style !== 'fractional') || (joined && !['fractional', 'numeric', '2-digit'].includes(style))) throw new RangeError(`Invalid value for option ${unit}${display === 'always' && style === 'fractional' ? 'Display' : ''}`);
      if (joined && (unit === 'minutes' || unit === 'seconds') && (before === 'numeric' || before === '2-digit')) style = '2-digit';
      s.units[unit] = { style, display };
      before = style;
    }
    s.fractionalDigits = numberOption(options.fractionalDigits, 0, 9, undefined, 'fractionalDigits');
    adopt(this, new.target, DurationFormat, s);
  }
}
const badDuration = () => new RangeError('Temporal error: Duration was not valid.');
/** Reads "P1Y2M3DT4H5.6S". */
function durationText(text) {
  const m = /^([+-])?P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)(?:[.,](\d{1,9}))?H)?(?:(\d+)(?:[.,](\d{1,9}))?M)?(?:(\d+)(?:[.,](\d{1,9}))?S)?)?$/i.exec(text);
  if (m === null || /[PT]$/i.test(text) || (m[7] !== undefined && (m[8] !== undefined || m[10] !== undefined)) || (m[9] !== undefined && m[10] !== undefined)) throw new RangeError('Temporal error: Invalid duration designator.');
  const sign = m[1] === '-' ? -1 : 1, n = (i) => Number(m[i] ?? 0), out = [n(2), n(3), n(4), n(5), n(6), n(8), n(10), 0, 0, 0];
  let rest = m[7] !== undefined ? Number(m[7].padEnd(9, '0')) * 3600 : m[9] !== undefined ? Number(m[9].padEnd(9, '0')) * 60 : m[11] !== undefined ? Number(m[11].padEnd(9, '0')) : 0; // nanoseconds
  if (m[7] !== undefined) { out[5] = Math.floor(rest / 6e10); rest %= 6e10; }
  if (m[7] !== undefined || m[9] !== undefined) { out[6] = Math.floor(rest / 1e9); rest %= 1e9; }
  out[7] = Math.floor(rest / 1e6); out[8] = Math.floor(rest / 1e3) % 1000; out[9] = rest % 1000;
  return Object.fromEntries(durationUnits.map((u, i) => [u, out[i] * sign + 0]));
}
function durationOf(value) {
  if (typeof value === 'string') return check(durationText(value));
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) throw new TypeError('Temporal error: Duration argument must be Duration or string.');
  const out = {};
  let any = false;
  for (const unit of [...durationUnits].sort()) {
    const v = value[unit];
    if (v === undefined) { out[unit] = 0; continue; }
    any = true;
    const n = Number(v);
    if (!Number.isInteger(n)) throw new RangeError('Temporal error: Expected finite integer.');
    out[unit] = n + 0;
  }
  if (!any) throw new TypeError('Temporal error: Did not provide any valid Duration fields.');
  return check(out);
}
function check(d) {
  const signs = new Set(durationUnits.map((u) => Math.sign(d[u])).filter(Boolean));
  if (signs.size > 1 || ['years', 'months', 'weeks'].some((u) => Math.abs(d[u]) >= 2 ** 32)) throw badDuration();
  const total = BigInt(d.days) * 86400n + BigInt(d.hours) * 3600n + BigInt(d.minutes) * 60n + BigInt(d.seconds), ns = total * 1000000000n + BigInt(d.milliseconds) * 1000000n + BigInt(d.microseconds) * 1000n + BigInt(d.nanoseconds);
  if ((ns < 0n ? -ns : ns) >= 2n ** 53n * 1000000000n) throw badDuration();
  return d;
}
const styled = (s, options) => {
  const key = JSON.stringify(options);
  s.formats ??= new Map();
  let f = s.formats.get(key);
  if (f === undefined) s.formats.set(key, f = numbers.setUp(s.dataLocale, { __proto__: null, numberingSystem: s.numberingSystem, ...options }));
  return f;
};
function durationParts(s, value) {
  const d = durationOf(value), groups = [];
  let negative = durationUnits.some((u) => d[u] < 0), joining = false, done = false;
  for (const [i, unit] of durationUnits.entries()) {
    if (done) break;
    let { style, display } = s.units[unit], v = d[unit], options = {};
    const next = durationUnits[i + 1], single = unit.slice(0, -1);
    if ((unit === 'seconds' || unit === 'milliseconds' || unit === 'microseconds') && s.units[next].style === 'fractional') {
      // smaller units become the fraction
      const scale = { seconds: 9, milliseconds: 6, microseconds: 3 }[unit];
      let n = BigInt(d.nanoseconds) + BigInt(d.microseconds) * 1000n;
      if (scale > 3) n += BigInt(d.milliseconds) * 1000000n;
      if (scale > 6) n += BigInt(d.seconds) * 1000000000n;
      const text = `${n < 0n ? -n : n}`.padStart(scale + 1, '0');
      v = n === 0n ? 0 : `${n < 0n ? '-' : ''}${text.slice(0, -scale)}.${text.slice(-scale)}`;
      options = { maximumFractionDigits: s.fractionalDigits ?? 9, minimumFractionDigits: s.fractionalDigits ?? 0, roundingMode: 'trunc' };
      done = true;
    }
    const zero = v === 0, needed = unit === 'minutes' && joining && (s.units.seconds.display === 'always' || d.seconds !== 0 || d.milliseconds !== 0 || d.microseconds !== 0 || d.nanoseconds !== 0);
    if (zero && display === 'auto' && !needed) continue;
    if (negative) { negative = false; if (zero) v = -0; } else options.signDisplay = 'never';
    if (style === '2-digit') options.minimumIntegerDigits = 2;
    if (style === 'numeric' || style === '2-digit') options.useGrouping = false;
    else Object.assign(options, { style: 'unit', unit: single, unitDisplay: style });
    const parts = numbers.formatParts(styled(s, options), v).map((p) => ({ ...p, unit: single }));
    if (joining) groups.at(-1).push({ type: 'literal', value: s.data.dates.colon }, ...parts);
    else groups.push(parts);
    joining = style === 'numeric' || style === '2-digit';
  }
  const style = s.style === 'digital' ? 'short' : s.style;
  return joinList(s.data, `unit ${style}`, groups);
}
define(DurationFormat.prototype, {
  resolvedOptions() {
    const s = slotsOf(this, 'DurationFormat', 'resolvedOptions'), out = { locale: s.locale, numberingSystem: s.numberingSystem, style: s.style };
    for (const unit of durationUnits) { const { style, display } = s.units[unit]; out[unit] = style === 'fractional' ? 'numeric' : style; out[`${unit}Display`] = display; }
    if (s.fractionalDigits !== undefined) out.fractionalDigits = s.fractionalDigits;
    return out;
  },
  format(duration) { return join(durationParts(slotsOf(this, 'DurationFormat', 'format'), duration)); },
  formatToParts(duration) { return durationParts(slotsOf(this, 'DurationFormat', 'formatToParts'), duration); },
  [Symbol.toStringTag]: 'Intl.DurationFormat',
});
define(DurationFormat, statics);

module.exports = { ListFormat, RelativeTimeFormat, DisplayNames, DurationFormat };
