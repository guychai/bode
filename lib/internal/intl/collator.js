'use strict';
// Intl.Collator. The tables and the comparison are in src/collation.blood; this chooses the table.
const { adopt, kinds, slotsOf, define, getOption, coerceOptions, canonicalizeList, asks, resolveLocale, dataFor, supportedLocalesOf, isPunctuationIgnored, collationsOf } = require('internal/intl/locale');
const { legacy, allocate } = require('internal/intl/number');

// The languages that sort ASCII in a way of their own (tools/gen_collation.mjs); for the others src/collation.blood needs no table for it.
// (Serbian does so in Latin letters only.)
const own = new Set('az blo br bs ceb cs cy da dsb ee et fil fo fy ha haw hr hsb hu ig kl lt lv nb nn no om sh sk sq to tr uz yo'.split(' '));
const strengths = { __proto__: null, base: 1, accent: 2, variant: 3, case: 4 }, NUMERIC = 8, LOWER_FIRST = 16, UPPER_FIRST = 32, SHIFTED = 64, PLAIN = 128, NO_TABLES = 256, PLACES = 1024;
// ICU's names for ways to sort, where they are others.
const longNames = { __proto__: null, dict: 'dictionary', phonebk: 'phonebook', trad: 'traditional' };
/** The place of the table for a locale and a way to sort. */
function tableOf(locale, collation) {
  for (let name = locale.split('-u-')[0].replaceAll('-', '_'); ; name = name.includes('_') ? name.replace(/_[^_]*$/, '') : 'root') {
    let at = sys.collationAt(name);
    if (at === -1 && name !== 'root') continue;
    if (at > 0 && collation !== 'default') { const of = sys.collationAt(`${name}/${longNames[collation] ?? collation}`); if (of > 0) at = of; }
    return at;
  }
}
/** The order of two strings: -1, 0 or 1. */
function compare(s, a, b) {
  const r = sys.collate(s.key, a, b);
  if (r !== undefined) return r;
  // the first time that it needs a table, and after the program came out of a snapshot of another process
  const at = tableOf(s.dataLocale, s.usage === 'search' ? 'search' : s.collation);
  s.key = s.key % PLACES + (at === undefined ? NO_TABLES : at * PLACES);
  return sys.collate(s.key, a, b) ?? 0;
}

/** What the options say, in the order in which they are asked for. */
function read(options) {
  options = coerceOptions(options);
  const usage = getOption(options, 'usage', 'string', ['sort', 'search'], 'sort');
  getOption(options, 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
  const collation = getOption(options, 'collation', 'string'), numeric = getOption(options, 'numeric', 'boolean'), caseFirst = getOption(options, 'caseFirst', 'string', ['upper', 'lower', 'false']);
  if (collation !== undefined && !/^[a-z\d]{3,8}(?:-[a-z\d]{3,8})*$/i.test(collation)) throw new RangeError(`Invalid collation : ${collation}`);
  return { usage, collation, numeric, caseFirst, sensitivity: getOption(options, 'sensitivity', 'string', ['base', 'accent', 'case', 'variant'], 'variant'), ignorePunctuation: getOption(options, 'ignorePunctuation', 'boolean') };
}
function setUp(requested, { usage, collation, numeric, caseFirst, sensitivity, ignorePunctuation }) {
  const s = { __proto__: null, kind: 'Collator', usage, sensitivity };
  const r = resolveLocale('Collator', requested, { co: collation, kn: numeric === undefined ? undefined : `${numeric}`, kf: caseFirst }, { co: (v, locale) => collationsOf(locale).includes(v), kn: (v) => v === 'true' || v === 'false', kf: (v) => ['upper', 'lower', 'false'].includes(v) });
  s.locale = r.locale;
  s.data = dataFor(r.dataLocale);
  s.numeric = r.kn === 'true';
  const usual = usage === 'sort' && r.co === undefined; // (what a language wants otherwise is said by its own table for sorting)
  s.caseFirst = r.kf ?? (usual && /^(?:da|mt)\b/.test(r.dataLocale) ? 'upper' : 'false');
  s.ignorePunctuation = ignorePunctuation ?? (usual && isPunctuationIgnored(r.dataLocale));
  const { language } = s.data;
  s.collation = r.co ?? (language !== 'zh' ? 'default' : /TW|HK|MO|Hant/.test(r.dataLocale) ? 'stroke' : 'pinyin');
  s.dataLocale = /-va-posix\b/.test(r.locale) ? `${r.dataLocale}-POSIX` : r.dataLocale;
  s.key = strengths[s.sensitivity] + (s.numeric ? NUMERIC : 0) + (s.caseFirst === 'upper' ? UPPER_FIRST : s.caseFirst === 'lower' ? LOWER_FIRST : 0) + (s.ignorePunctuation ? SHIFTED : 0);
  if ((s.key & ~NUMERIC) < NUMERIC && usual && s.dataLocale === r.dataLocale && !own.has(language) && !s.dataLocale.startsWith('sr-Latn')) s.key += PLAIN;
  return s;
}
function Collator(locales = undefined, options = undefined) {
  const self = allocate(new.target, Collator);
  adopt(self, new.target, Collator, setUp(canonicalizeList(locales, 'Intl.Collator'), read(options)));
  return self;
}
Object.defineProperty(Collator, 'length', { value: 0 });
Object.defineProperty(Collator, 'prototype', { writable: false });
define(Collator.prototype, {
  resolvedOptions() { const { locale, usage, sensitivity, ignorePunctuation, collation, numeric, caseFirst } = slotsOf(this, 'Collator', 'resolvedOptions'); return { locale, usage, sensitivity, ignorePunctuation, collation, numeric, caseFirst }; },
  get compare() { const s = slotsOf(this, 'Collator', 'get compare'); return (s.bound ??= Object.defineProperty((x, y) => compare(s, typeof x === 'string' ? x : `${x}`, typeof y === 'string' ? y : `${y}`), 'name', { value: '' })); },
  [Symbol.toStringTag]: 'Intl.Collator',
});
define(Collator, { supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf('Collator', locales, options); } });

const none = read(undefined), MOST = 100;
/** The collators of localeCompare by their locales, if these are a string or nothing, and by what the options say. */
const known = new Map();
function remember(locales, purpose) {
  const requested = canonicalizeList(locales, purpose), of = { requested, plain: setUp(requested, none), others: new Map(), last: undefined, lastOf: undefined };
  if (known.size >= MOST) known.clear();
  known.set(locales, of);
  return of;
}
/** The key of the collator for these locales, without options. */
const keyOf = (locales) => (known.get(locales) ?? remember(locales, 'Intl.Collator')).plain.key;
/** String.prototype.localeCompare, for strings. */
function localeCompare(a, b, locales, options) {
  const purpose = options === undefined ? 'Intl.Collator' : 'String.prototype.localeCompare';
  if (locales !== undefined && typeof locales !== 'string') return compare(setUp(canonicalizeList(locales, purpose), options === undefined ? none : read(options)), a, b);
  const of = known.get(locales) ?? remember(locales, purpose);
  if (options === undefined) return compare(of.plain, a, b);
  asks(purpose);
  const o = read(options), { last } = of;
  // (most programs ask for the same again and again)
  if (last !== undefined && last.usage === o.usage && last.collation === o.collation && last.numeric === o.numeric && last.caseFirst === o.caseFirst && last.sensitivity === o.sensitivity && last.ignorePunctuation === o.ignorePunctuation) return compare(of.lastOf, a, b);
  const name = `${o.usage} ${o.collation} ${o.numeric} ${o.caseFirst} ${o.sensitivity} ${o.ignorePunctuation}`;
  let s = of.others.get(name);
  if (s === undefined) {
    if (of.others.size >= MOST) of.others.clear();
    of.others.set(name, s = setUp(of.requested, o));
  }
  of.last = o; of.lastOf = s;
  return compare(s, a, b);
}
module.exports = { Collator, localeCompare, keyOf };
