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

let standardNumber, lastNumber, lastLocale, formatNumber, order, usual = { __proto__: null, key: 0 };
function numberToLocale(value, locales, options) {
  if (options === undefined) {
    if (standardNumber !== undefined && locales === undefined) return formatNumber(standardNumber, value);
    if (lastNumber !== undefined && locales === lastLocale) return formatNumber(lastNumber, value);
  }
  const { setUp, format } = lazy.number;
  formatNumber = format;
  if (options === undefined) {
    if (locales === undefined) return format(standardNumber = setUp(undefined, undefined), value);
    if (typeof locales === 'string') { lastNumber = setUp(locales, undefined); lastLocale = locales; return format(lastNumber, value); }
  }
  return format(setUp(locales, options), value);
}
const { apply } = Reflect, numberValue = Number.prototype.valueOf, bigintValue = BigInt.prototype.valueOf, dateValue = Date.prototype.getTime, { toUpperCase, toLowerCase } = String.prototype;
function unwrap(read, self, name, kind) {
  try { return apply(read, self, []); } catch { throw new TypeError(`${name} requires that 'this' be a ${kind}`); }
}
function textOf(self, name) {
  if (self === undefined || self === null) throw new TypeError(`String.prototype.${name} called on null or undefined`);
  return `${self}`;
}
let caseLocale = null, casing;
/** The language whose rules for case apply. The last answer is kept: most programs ask for one locale, or for none. */
function caseLanguage(locales) {
  if (locales === caseLocale) return casing;
  const language = findCaseLanguage(locales);
  if (locales === undefined || typeof locales === 'string') { caseLocale = locales; casing = language; }
  return language;
}
function findCaseLanguage(locales) {
  if (typeof locales === 'string' && /^(?:en|de|fr|es|it|pt|nl|sv|ja|zh|ko|ru)(?:-[A-Z]{2})?$/.test(locales)) return '';
  const { canonicalizeList, defaultLocale } = lazy.locale;
  return (canonicalizeList(locales)[0] ?? defaultLocale()).split('-')[0];
}
function upper(text, locales) {
  switch (caseLanguage(locales)) {
    case 'tr': case 'az': return apply(toUpperCase, text.replaceAll('i', '\u0130'), []);
    case 'lt': return apply(toUpperCase, text.replace(require('internal/intl/marks').softDotted, '$1'), []);
    case 'el': return require('internal/intl/greek')(text);
    default: return apply(toUpperCase, text, []);
  }
}
function lower(text, locales) {
  const language = caseLanguage(locales);
  if (language !== 'tr' && language !== 'az' && language !== 'lt') return apply(toLowerCase, text, []);
  const { below, above } = require('internal/intl/marks');
  switch (language) {
    case 'tr': case 'az': return apply(toLowerCase, text.replace(new RegExp(`I(${below}*)\u0307`, 'gu'), 'i$1').replaceAll('\u0130', 'i').replaceAll('I', '\u0131'), []);
    case 'lt': return apply(toLowerCase, text.replace(new RegExp(`[IJ\u012e](?=${below}*${above})`, 'gu'), (c) => `${c}\u0307`).replaceAll('\u00cc', 'i\u0307\u0300').replaceAll('\u00cd', 'i\u0307\u0301').replaceAll('\u0128', 'i\u0307\u0303'), []);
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
  require('internal/shared_objects').intlOf.set(g.Object.prototype, (name) => require('internal/builtins')(`internal/intl/${classes[name]}`)[name]);
  replace(g.Number.prototype, { toLocaleString(locales, options) { const value = unwrap(numberValue, this, 'Number.prototype.toLocaleString', 'Number'); if (options !== undefined) lazy.locale.during('Number.prototype.toLocaleString'); return numberToLocale(value, locales, options); } }, 0);
  replace(g.BigInt.prototype, { toLocaleString(locales, options) { const value = unwrap(bigintValue, this, 'BigInt.prototype.toLocaleString', 'BigInt'); if (options !== undefined) lazy.locale.during('BigInt.prototype.toLocaleString'); return numberToLocale(value, locales, options); } }, 0);
  const time = (self, name) => { try { return apply(dateValue, self, []); } catch { throw lazy.locale.incompatible(`Date.prototype.${name}`, self); } };
  replace(g.Date.prototype, {
    toLocaleString(locales, options) { const t = time(this, 'toLocaleString'); if (options !== undefined) lazy.locale.during('Date.prototype.toLocaleString'); return lazy.datetime.dateToLocale(t, locales, options, 'any', 'all'); },
    toLocaleDateString(locales, options) { const t = time(this, 'toLocaleDateString'); if (options !== undefined) lazy.locale.during('Date.prototype.toLocaleDateString'); return lazy.datetime.dateToLocale(t, locales, options, 'date', 'date'); },
    toLocaleTimeString(locales, options) { const t = time(this, 'toLocaleTimeString'); if (options !== undefined) lazy.locale.during('Date.prototype.toLocaleTimeString'); return lazy.datetime.dateToLocale(t, locales, options, 'time', 'time'); },
  }, 0);
  replace(g.String.prototype, { localeCompare(that, locales, options) {
    // the way of nearly all calls; the first one makes the collator
    if (locales === undefined && options === undefined && typeof this === 'string' && typeof that === 'string') { const r = sys.collate(usual.key, this, that); if (r !== undefined) return r; }
    const text = textOf(this, 'localeCompare');
    that = `${that}`;
    if (order === undefined) { order = lazy.collator.localeCompare; usual = lazy.collator.usual(); }
    return order(text, that, locales, options);
  } }, 1);
  replace(g.String.prototype, {
    toLocaleUpperCase(locales) { const text = textOf(this, 'toLocaleUpperCase'); return upper(text, locales); },
    toLocaleLowerCase(locales) { const text = textOf(this, 'toLocaleLowerCase'); return lower(text, locales); },
  }, 0);
}
module.exports = { install };
