'use strict';
// Intl.Collator. The order of characters is CLDR's root order with the letters languages add to it;
// strings are compared by letters, then by accents, then by case.
const { adopt, kinds, slotsOf, define, getOption, coerceOptions, canonicalizeList, resolveLocale, dataFor, supportedLocalesOf, isPunctuationIgnored, collationsOf } = require('internal/intl/locale');
const { legacy, allocate } = require('internal/intl/number');

// The weight of a character: letter * 2^16 + accent * 2^8 + case; of Latin letters added by a language, letters in between.
const STEP = 64;
let root;
/** The weights of the root order: { weights: Map char -> [letter, accent, case], digits, variable }. */
function rootOrder() {
  if (root !== undefined) return root;
  const { order, expansions } = require('internal/intl/order_root'), weights = new Map();
  let letter = 0, accent = 0, form = 0, variable = 0;
  for (let i = 0; i < order.length; i++) {
    const c = order[i];
    if (c === '\n') { letter += STEP; accent = 0; form = -1; continue; }
    if (c === '\t') { accent++; form = -1; continue; }
    if (c === '`') variable = letter; // symbols and what follows them are never ignored
    weights.set(c, [letter, accent === 0 ? 0 : 127 + accent, ++form]);
  }
  return (root = { weights, expansions, variable, last: letter + STEP });
}
/** Letters of a language as weights: { chars: Map, pairs: Map } */
const tailored = new Map();
function lettersOf(text) {
  let out = tailored.get(text);
  if (out !== undefined) return out;
  const { weights } = rootOrder(), own = new Map(), put = (s, letter, accent) => {
    own.set(s, [letter, accent, 0]);
    if (s.length === 1) own.set(s.toUpperCase(), [letter, accent, 1]);
    else { own.set(s[0].toUpperCase() + s.slice(1), [letter, accent, 1]); own.set(s.toUpperCase(), [letter, accent, 2]); }
  };
  for (const chain of text === '' ? [] : text.split(' ')) {
    let [letter, accent] = weights.get(chain[0]);
    for (const [, how, s] of chain.slice(1).matchAll(/([<=])([^<=]+)/g)) { if (how === '<') { letter++; accent = 0; } else accent++; put(s, letter, accent); }
  }
  out = { own, longest: Math.max(1, ...[...own.keys()].map((k) => k.length)) };
  tailored.set(text, out);
  return out;
}
// In German phone books ä is ae; private characters stand for the pairs.
const umlauts = { ä: '\ue000', ö: '\ue001', ü: '\ue002', Ä: '\ue003', Ö: '\ue004', Ü: '\ue005' }, umlautPairs = ['ae', 'oe', 'ue', 'Ae', 'Oe', 'Ue'];
const ideographs = new Map();
function ideographOrder(name) {
  let order = ideographs.get(name);
  if (order === undefined) { ideographs.set(name, order = new Map()); let i = 0; for (const c of require('internal/builtins')(`internal/intl/order_${name}`)) order.set(c, i++); }
  return order;
}
const marks = '\u0301\u0300\u0306\u0302\u030c\u030a\u0308\u030b\u0303\u0307\u0338\u0327\u0328\u0304', markOrder = (c) => { const at = marks.indexOf(c); return at === -1 ? 32 + (c.codePointAt(0) & 0x7f) : at + 1; };
const isDigit = (c) => c >= '0' && c <= '9';
/** What a string is compared by: lists of letters, accents and cases. */
function keyOf(s, text) {
  const { weights, expansions, variable, last } = rootOrder(), { own, longest } = lettersOf(s.sorting), letters = [], accents = [], forms = [];
  // (marks go with what is before them, also if that is ignored. Those before the first letter count more than any accent of a letter does)
  let ignored = false;
  const push = (letter, accent, form) => { ignored = false; letters.push(letter); accents.push(accent); forms.push(form); };
  const plain = (c) => {
    const w = weights.get(c);
    if (w !== undefined) { if ((ignored = s.ignorePunctuation && w[0] < variable) === false) push(w[0], w[1], w[2]); return true; }
    const e = expansions[c] ?? umlautPairs[c.charCodeAt(0) - 0xe000];
    if (e !== undefined) { for (const x of e) { const [l, , f] = weights.get(x); push(l, 127, f); } return true; }
    return false;
  };
  text = text.normalize('NFC');
  if (s.phonebook) text = text.replace(/[äöüÄÖÜ]/g, (c) => umlauts[c]);
  for (let i = 0; i < text.length;) {
    if (own.size > 0) {
      let found;
      for (let n = Math.min(longest, text.length - i); n > 0; n--) if ((found = own.get(text.slice(i, i + n))) !== undefined) { push(...found); i += n; break; }
      if (found !== undefined) continue;
    }
    if (s.numeric && isDigit(text[i])) {
      let end = i;
      while (end < text.length && isDigit(text[end])) end++;
      const number = text.slice(i, end).replace(/^0+(?=\d)/, '');
      push(weights.get('0')[0], 0, 0); push(number.length, 0, 0);
      for (const d of number) push(+d, 0, 0);
      i = end;
      continue;
    }
    const code = text.codePointAt(i), c = String.fromCodePoint(code);
    i += c.length;
    if (plain(c)) continue;
    if (code >= 0x4e00 && code < 0x9fa6 && s.ideographs !== undefined) { const at = ideographOrder(s.ideographs).get(c); push(s.data.language === 'zh' ? weights.get('a')[0] - 1 + at / 0x10000 : last + at, 0, 0); continue; }
    if (code >= 0xac00 && code < 0xd7b0) { push(weights.get('\u3041')[0] - 1 + (code - 0xac00) / 0x10000, 0, 0); continue; } // Hangul comes before kana
    if ((code >= 0x3400 && code < 0xa000) || code >= 0x20000) { push(last + 0x20000 + code, 0, 0); continue; }
    const pieces = c.normalize('NFKD');
    if (pieces === c && /^\p{S}$/u.test(c)) { push(weights.get('$')[0] - STEP * 2 + code / 0x200000, 0, 0); continue; } // emoji come before signs of currencies
    for (const p of pieces) {
      if (/^\p{M}$/u.test(p)) { if (ignored) continue; if (letters.length > 0) accents[accents.length - 1] = accents.at(-1) * 256 + markOrder(p); else accents.push(2 ** 40 + markOrder(p)); continue; }
      if (/^[\p{C}]$/u.test(p) || plain(p)) continue;
      if (p === c || pieces.length === 1) push(last + 0x40000 + p.codePointAt(0), 0, 0); else for (const q of p.normalize('NFD')) plain(q);
    }
  }
  return { letters, accents, forms };
}
function compareLists(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}
// The characters of ASCII in the root order: their places, and in the lowest bit whether it is a capital letter. 0 is for those that are ignored.
const places = new Uint8Array(128);
{
  const order = ' _-,;:!?.\'"()[]{}@*/\\&#%`^+<=>|~$0123456789abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i < order.length; i++) { places[order.charCodeAt(i)] = i + 1 << 1; if (i > 43) places[order.charCodeAt(i) - 32] = i + 1 << 1 | 1; }
}
/** Compares strings that have nothing but such characters up to where they differ; undefined if they have others. What follows a character may change it, as an accent does. */
function compareQuickly(s, a, b) {
  const n = Math.min(a.length, b.length);
  let form = 0;
  for (let i = 0; i < n; i++) {
    const c = a.charCodeAt(i), d = b.charCodeAt(i);
    if (c > 127 || d > 127) return undefined;
    const x = places[c], y = places[d];
    if (x === 0 || y === 0) return undefined;
    if (x === y) continue;
    if (x >> 1 !== y >> 1) return a.charCodeAt(i + 1) > 127 || b.charCodeAt(i + 1) > 127 ? undefined : x < y ? -1 : 1;
    if (form === 0) form = x < y ? -1 : 1;
  }
  if (a.length !== b.length) {
    const c = (a.length < b.length ? b : a).charCodeAt(n);
    return c > 127 || places[c] === 0 ? undefined : a.length < b.length ? -1 : 1;
  }
  if (s.sensitivity === 'base' || s.sensitivity === 'accent') return 0;
  return s.caseFirst === 'upper' ? -form || 0 : form;
}
function compare(s, a, b) {
  if (a === b) return 0;
  if (s.quick) { const way = compareQuickly(s, a, b); if (way !== undefined) return way; }
  const x = keyOf(s, a), y = keyOf(s, b), letters = compareLists(x.letters, y.letters);
  if (letters !== 0 || s.sensitivity === 'base') return letters;
  if (s.sensitivity !== 'case') { const accents = compareLists(x.accents, y.accents); if (accents !== 0 || s.sensitivity === 'accent') return accents; }
  const forms = compareLists(x.forms, y.forms);
  return s.caseFirst === 'upper' ? -forms || 0 : forms;
}

function setUp(locales, options) {
  const requested = canonicalizeList(locales, 'Intl.Collator'), s = { __proto__: null, kind: 'Collator' };
  options = coerceOptions(options);
  s.usage = getOption(options, 'usage', 'string', ['sort', 'search'], 'sort');
  getOption(options, 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
  const collation = getOption(options, 'collation', 'string'), numeric = getOption(options, 'numeric', 'boolean'), caseFirst = getOption(options, 'caseFirst', 'string', ['upper', 'lower', 'false']);
  if (collation !== undefined && !/^[a-z\d]{3,8}(?:-[a-z\d]{3,8})*$/i.test(collation)) throw new RangeError(`Invalid collation : ${collation}`);
  const r = resolveLocale('Collator', requested, { co: collation, kn: numeric === undefined ? undefined : `${numeric}`, kf: caseFirst }, { co: (v, locale) => collationsOf(locale).includes(v), kn: (v) => v === 'true' || v === 'false', kf: (v) => ['upper', 'lower', 'false'].includes(v) });
  s.locale = r.locale;
  s.data = dataFor(r.dataLocale);
  s.numeric = r.kn === 'true';
  s.caseFirst = r.kf ?? (r.dataLocale === 'da' || r.dataLocale === 'mt' ? 'upper' : 'false');
  s.sensitivity = getOption(options, 'sensitivity', 'string', ['base', 'accent', 'case', 'variant'], 'variant');
  s.ignorePunctuation = getOption(options, 'ignorePunctuation', 'boolean', undefined, isPunctuationIgnored(r.dataLocale));
  const { language } = s.data;
  const own = language === 'zh' ? (/TW|HK|MO|Hant/.test(r.dataLocale) ? 'stroke' : 'pinyin') : 'default';
  s.collation = r.co ?? own;
  s.ideographs = ['pinyin', 'stroke', 'zhuyin', 'unihan'].includes(s.collation) ? s.collation : language === 'zh' ? own : language === 'ja' ? 'japanese' : undefined;
  s.phonebook = s.collation === 'phonebk' || (language === 'de' && s.usage === 'search');
  s.sorting = s.data.ways?.[s.collation] ?? s.data.sorting;
  s.quick = !s.numeric && s.sorting === '' && !s.ignorePunctuation;
  return s;
}
function Collator(locales = undefined, options = undefined) {
  const self = allocate(new.target, Collator);
  adopt(self, new.target, Collator, setUp(locales, options));
  return self;
}
Object.defineProperty(Collator, 'length', { value: 0 });
Object.defineProperty(Collator, 'prototype', { writable: false });
define(Collator.prototype, {
  resolvedOptions() { const { locale, usage, sensitivity, ignorePunctuation, collation, numeric, caseFirst } = slotsOf(this, 'Collator', 'resolvedOptions'); return { locale, usage, sensitivity, ignorePunctuation, collation, numeric, caseFirst }; },
  get compare() { const s = slotsOf(this, 'Collator', 'get compare'); return (s.bound ??= Object.defineProperty((x, y) => compare(s, `${x}`, `${y}`), 'name', { value: '' })); },
  [Symbol.toStringTag]: 'Intl.Collator',
});
define(Collator, { supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf('Collator', locales, options); } });

let standard;
/** String.prototype.localeCompare, for strings. */
function localeCompare(a, b, locales, options) {
  if (locales === undefined && options === undefined) return compare(standard ??= setUp(undefined, undefined), a, b);
  return compare(setUp(locales, options), a, b);
}
module.exports = { Collator, localeCompare };
