'use strict';
// The Intl object, and the methods of other built-ins that depend on the locale. All of it is loaded when first used.
const { defineLazy } = require('internal/util');

const lazy = { get number() { return require('internal/intl/number'); }, get datetime() { return require('internal/intl/datetime'); }, get collator() { return require('internal/intl/collator'); }, get locale() { return require('internal/intl/locale'); } };
const classes = { DateTimeFormat: 'datetime', NumberFormat: 'number', Collator: 'collator', PluralRules: 'number', RelativeTimeFormat: 'others', ListFormat: 'others', Locale: 'locale', DisplayNames: 'others', Segmenter: 'segmenter', DurationFormat: 'others' };

const supported = {
  calendar: () => Object.keys(require('internal/intl/calendar').calendars),
  collation: () => { const { about } = require('internal/intl/locale'); return [...new Set([about.rootCollations, ...Object.values(about.collations)].flatMap((l) => l.split('+')))].sort(); },
  // all that have a name, as the standard has it; V8 leaves out those that are no longer in use
  currency: () => lazy.locale.dataFor('en').display.currencies.split('|').map((c) => c.slice(0, 3)).sort(),
  numberingSystem: () => Object.keys(lazy.locale.digitSets).sort(),
  timeZone: () => require('internal/intl/zones').allZones(),
  unit: () => [...require('internal/intl/shared').units].sort(),
};
function makeIntl(g) {
  const intl = new g.Object();
  lazy.locale.define(intl, {
    getCanonicalLocales(locales) { return lazy.locale.canonicalizeList(locales); },
    supportedValuesOf(key) { key = `${key}`; if (!Object.hasOwn(supported, key)) throw new RangeError(`Invalid key : ${key}`); return supported[key](); },
    [Symbol.toStringTag]: 'Intl',
  });
  for (const [name, file] of Object.entries(classes)) Object.defineProperty(intl, name, { __proto__: null, value: require('internal/builtins')(`internal/intl/${file}`)[name], writable: true, enumerable: false, configurable: true });
  return intl;
}

let standardNumber;
function numberToLocale(value, locales, options) {
  const { setUp, format } = lazy.number;
  if (locales === undefined && options === undefined) return format(standardNumber ??= setUp(undefined, undefined), value);
  return format(setUp(locales, options), value);
}
const { apply } = Reflect, numberValue = Number.prototype.valueOf, bigintValue = BigInt.prototype.valueOf, dateValue = Date.prototype.getTime, dateText = Date.prototype.toString, { toUpperCase, toLowerCase } = String.prototype;
function unwrap(read, self, name, kind) {
  try { return apply(read, self, []); } catch { throw new TypeError(`${name} requires that 'this' be a ${kind}`); }
}
function textOf(self, name) {
  if (self === undefined || self === null) throw new TypeError(`String.prototype.${name} called on null or undefined`);
  return `${typeof self === 'symbol' ? unwrap(numberValue, self) : self}`;
}
// Marks below a letter, those above it, and the letters whose dot goes when a mark is put above them.
const ranges = (text) => {
  let at = 0;
  return `[${text.split(' ').map((r) => { const [skip, more = '0'] = r.split('.'), from = at + parseInt(skip, 16); at = from + parseInt(more, 16); return `\\u{${from.toString(16)}}-\\u{${at.toString(16)}}`; }).join('')}]`;
};
const below = ranges('315.27 9 2.2 4.1 5.3 2.2 2.6 22f 5 4.1 7.5 3 3.1 2.d 2 2.1 3 2 51.2 31.7 3.1 6 3 11 73 7 3 24 20 3 3.2 2.1 2 4 2 2 2 aa b 5c.2 3e.2 34.4 10 3 3 4.5 4 3.1 42 11 5 6a 11 6f 11 6f 11 6f 11 80 6f 11 8.1 66 11 6e.1 11 7d 6e.2 e.3 6d.2 e.3 4d.1 1c 2 2 38.1 2 6.3 3 4 42 71 2.1 53 687.1 1f 9e d7 90 2 dd 48 1f 36.5 3 2.1 3.1 6 6a 10 28 3e.1 3b c.1 44 9d.5 3.3 3.6 5 d5 8 3.3 26.4 2.1 2 2d3.1 5.2 b.1 2 2.5 c90 2ab.5 6a.1 776c 26 98 67.2 26 60 d f4 42 f7 4f31 309.6 3d0 e3 72d 2c.1 5 a7 417.2 47.1 4 2.3 33 2 c1 2a f 3a.1 79.1 3f 4d a 6b.1 b3.1 51.1 11 81.2 72 4 7c.1 fc.1 7f 77.1 74 10e.1 103.1 5 9d 54 13 52 1a6 103 2.1 52 1aa.1 41ed 9c1.4 4fc.1 4cad 14c7.4 4.5 9.7 8.1 1361.2 101 2e1.6 74');
const above = ranges('300.14 29.7 2 4.2 4.2 5 4 8.c 114.4 10b.3 2.2 3.5 7.1 2.1 3 15 4c.7 3c.1 3.4 2.1 78.6 3.3 2 3.1 3.1 44 2.1 2.1 4 3 2.2 2 2 2 2.1 a1.6 2 23.3 2.8 2.2 2.4 6a.1 4.3 2b.4 6.d 3.1 2.1 2.2 7.2 2.1 3.4 52 2.1 aa 584.1 3.1 3d6.2 47e 15d dd 5e.7 34.4 7.1 5.1 3.4 2.3 9d 2.6 15d.2 8.1 5 14 4.1 c7.1 2.6 2.1 5.24 6 3 2d2.1 3.3 4.1 5 6 2 7 bff.2 ef.1f 7870 5.9 21.1 51.1 1ef.11 1bf 2.1 4.1 6.1 2 535f.6 8.1 547.4 695 29 ad 23f.3 42.4 13e.1 9c.2 2 36 2 17c.2 264.6 4.4 ea 56d2.6 664f.4 21.3 95.2 dbc.6 2.10 3.6 2.1 2.4 65 a1.6 178 3e.3 200 ff 356.5');
const softDotted = new RegExp(`((?:[ij\\u012f\\u0249\\u0268\\u029d\\u02b2\\u03f3\\u0456\\u0458\\u1d62\\u1d96\\u1da4\\u1da8\\u1e2d\\u1ecb\\u2071\\u2148\\u2149\\u2c7c]|[\\u{1d422}\\u{1d423}\\u{1d456}\\u{1d457}\\u{1d48a}\\u{1d48b}\\u{1d4be}\\u{1d4bf}\\u{1d4f2}\\u{1d4f3}\\u{1d526}\\u{1d527}\\u{1d55a}\\u{1d55b}\\u{1d58e}\\u{1d58f}\\u{1d5c2}\\u{1d5c3}\\u{1d5f6}\\u{1d5f7}\\u{1d62a}\\u{1d62b}\\u{1d65e}\\u{1d65f}\\u{1d692}\\u{1d693}])${below}*)\\u0307`, 'gu');
/** The language whose rules for case apply. */
function caseLanguage(locales) {
  if (typeof locales === 'string' && /^(?:en|de|fr|es|it|pt|nl|sv|ja|zh|ko|ru)(?:-[A-Z]{2})?$/.test(locales)) return '';
  const { canonicalizeList, defaultLocale } = lazy.locale;
  return (canonicalizeList(locales)[0] ?? defaultLocale()).split('-')[0];
}
function upper(text, locales) {
  switch (caseLanguage(locales)) {
    case 'tr': case 'az': return apply(toUpperCase, text.replaceAll('i', '\u0130'), []);
    case 'lt': return apply(toUpperCase, text.replace(softDotted, '$1'), []);
    case 'el': return apply(toUpperCase, text.normalize('NFD').replace(/(\p{Script=Greek})([\u0300\u0301\u0304\u0306\u0313\u0314\u0342\u0345]*)(\u0308?)[\u0300\u0301\u0304\u0306\u0313\u0314\u0342\u0345]*/gu, '$1$3'), []).normalize('NFC');
    default: return apply(toUpperCase, text, []);
  }
}
function lower(text, locales) {
  switch (caseLanguage(locales)) {
    case 'tr': case 'az': return apply(toLowerCase, text.replace(new RegExp(`I(${below}*)\u0307`, 'gu'), 'i$1').replaceAll('\u0130', 'i').replaceAll('I', '\u0131'), []);
    case 'lt': return apply(toLowerCase, text.replace(new RegExp(`[IJ\u012e](?=${below}*${above})`, 'gu'), (c) => `${c}\u0307`).replaceAll('\u00cc', 'i\u0307\u0300').replaceAll('\u00cd', 'i\u0307\u0301').replaceAll('\u0128', 'i\u0307\u0303'), []);
    default: return apply(toLowerCase, text, []);
  }
}

/** Methods as those of built-in classes: hidden, without prototypes, and with the lengths the standard gives them. */
function replace(target, methods, length) {
  for (const name of Object.keys(methods)) {
    const value = methods[name];
    if (value.length !== length) Object.defineProperty(value, 'length', { __proto__: null, value: length });
    Object.defineProperty(target, name, { __proto__: null, value, writable: true, enumerable: false, configurable: true });
  }
}
/** Installs Intl into a global object: the main one, or that of a new context. */
function install(g) {
  defineLazy(g, 'Intl', () => makeIntl(g), false);
  replace(g.Number.prototype, { toLocaleString(locales, options) { const value = unwrap(numberValue, this, 'Number.prototype.toLocaleString', 'Number'); if (options !== undefined) lazy.locale.during('Number.prototype.toLocaleString'); return numberToLocale(value, locales, options); } }, 0);
  replace(g.BigInt.prototype, { toLocaleString(locales, options) { const value = unwrap(bigintValue, this, 'BigInt.prototype.toLocaleString', 'BigInt'); if (options !== undefined) lazy.locale.during('BigInt.prototype.toLocaleString'); return numberToLocale(value, locales, options); } }, 0);
  const time = (self, name) => {
    try { return apply(dateValue, self, []); } catch { /* the text of toString() names the receiver */ }
    try { return apply(dateText, self, []); } catch (err) { throw new TypeError(err.message.replace('toString', () => name)); }
  };
  replace(g.Date.prototype, {
    toLocaleString(locales, options) { const t = time(this, 'toLocaleString'); if (options !== undefined) lazy.locale.during('Date.prototype.toLocaleString'); return lazy.datetime.dateToLocale(t, locales, options, 'any', 'all'); },
    toLocaleDateString(locales, options) { const t = time(this, 'toLocaleDateString'); if (options !== undefined) lazy.locale.during('Date.prototype.toLocaleDateString'); return lazy.datetime.dateToLocale(t, locales, options, 'date', 'date'); },
    toLocaleTimeString(locales, options) { const t = time(this, 'toLocaleTimeString'); if (options !== undefined) lazy.locale.during('Date.prototype.toLocaleTimeString'); return lazy.datetime.dateToLocale(t, locales, options, 'time', 'time'); },
  }, 0);
  replace(g.String.prototype, { localeCompare(that, locales, options) { const text = textOf(this, 'localeCompare'); that = `${that}`; if (options !== undefined) lazy.locale.during('String.prototype.localeCompare'); return lazy.collator.localeCompare(text, that, locales, options); } }, 1);
  replace(g.String.prototype, {
    toLocaleUpperCase(locales) { const text = textOf(this, 'toLocaleUpperCase'); return upper(text, locales); },
    toLocaleLowerCase(locales) { const text = textOf(this, 'toLocaleLowerCase'); return lower(text, locales); },
  }, 0);
}
module.exports = { install };
