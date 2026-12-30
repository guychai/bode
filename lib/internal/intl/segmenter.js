'use strict';
// Intl.Segmenter, by the rules of UAX 29.
const { adopt, keep, kinds, incompatible, slotsOf, define, getOption, optionsObject, canonicalizeList, resolveLocale, supportedLocalesOf } = require('internal/intl/locale');

// ---- characters (graphemes)

const isExtend = /^[\p{Grapheme_Extend}\p{Emoji_Modifier}\u200d]$/u, isPicture = /^\p{Extended_Pictographic}$/u;
const isControl = /^[\p{Cc}\p{Zl}\p{Zp}\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff0-\ufffb\u{13430}-\u{1343f}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e001f}\u{e0080}-\u{e00ff}\u{e01f0}-\u{e0fff}]$/u;
const isSpacing = /^[\p{Mc}\u0e33\u0eb3]$/u, notSpacing = /^[\u102b\u102c\u1038\u1062-\u1064\u1067-\u106d\u1083\u1087-\u108c\u108f\u109a-\u109c\u1a61\u1a63\u1a64\uaa7b\uaa7d\u{11720}\u{11721}]$/u;
// What stands before a character that it belongs to.
const isPrepended = /^[\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u0d4e\u{110bd}\u{110cd}\u{111c2}\u{111c3}\u{113d1}\u{1193f}\u{11941}\u{11a84}-\u{11a89}\u{11d46}\u{11f02}]$/u;
const isRegional = (code) => code >= 0x1f1e6 && code <= 0x1f1ff;
// Consonants that a linker (virama) joins.
const isLinker = /^[\u094d\u09cd\u0acd\u0b4d\u0c4d\u0d4d\u1039\u17d2\u1a60\u1b44\u1bab\ua9c0\uaaf6\u{10a3f}\u{11133}\u{113d0}\u{1193e}\u{11a47}\u{11a99}\u{11f42}]$/u;
const isConsonant = /^[\u0915-\u0939\u0958-\u095f\u0978-\u097f\u0995-\u09a8\u09aa-\u09b0\u09b2\u09b6-\u09b9\u09dc\u09dd\u09df\u09f0\u09f1\u0a95-\u0aa8\u0aaa-\u0ab0\u0ab2\u0ab3\u0ab5-\u0ab9\u0af9\u0b15-\u0b28\u0b2a-\u0b30\u0b32\u0b33\u0b35-\u0b39\u0b5c\u0b5d\u0b5f\u0b71\u0c15-\u0c28\u0c2a-\u0c39\u0c58-\u0c5a\u0d15-\u0d3a\u1000-\u102a\u103f\u1050-\u1055\u105a-\u105d\u1061\u1065\u1066\u106e-\u1070\u1075-\u1081\u108e\u1780-\u17b3\u1a20-\u1a54\u1b0b\u1b0c\u1b13-\u1b33\u1b45-\u1b4c\u1b83-\u1ba0\u1bae\u1baf\u1bbb-\u1bbd\ua989-\ua98b\ua98f-\ua9b2\ua9e0-\ua9e4\ua9e7-\ua9ef\ua9fa-\ua9fe\uaa60-\uaa6f\uaa71-\uaa73\uaa7a\uaa7e\uaa7f\uaae0-\uaaea\uabc0-\uabda\u{10a00}\u{10a10}-\u{10a13}\u{10a15}-\u{10a17}\u{10a19}-\u{10a35}\u{11103}-\u{11126}\u{11144}\u{11147}\u{11380}-\u{11389}\u{1138b}\u{1138e}\u{11390}-\u{113b5}\u{11900}-\u{11906}\u{11909}\u{1190c}-\u{11913}\u{11915}\u{11916}\u{11918}-\u{1192f}\u{11a00}\u{11a0b}-\u{11a32}\u{11a50}\u{11a5c}-\u{11a83}\u{11f04}-\u{11f10}\u{11f12}-\u{11f33}]$/u;
/** Hangul: 1 leading, 2 vowel, 3 trailing, 4 syllable without and 5 with an end. */
const hangul = (c) => (c >= 0x1100 && c <= 0x115f) || (c >= 0xa960 && c <= 0xa97c) ? 1 : (c >= 0x1160 && c <= 0x11a7) || (c >= 0xd7b0 && c <= 0xd7c6) || c === 0x16d63 || (c >= 0x16d67 && c <= 0x16d6a) ? 2 : (c >= 0x11a8 && c <= 0x11ff) || (c >= 0xd7cb && c <= 0xd7fb) ? 3 : c >= 0xac00 && c <= 0xd7a3 ? ((c - 0xac00) % 28 === 0 ? 4 : 5) : 0;
/** Where the character that begins at `from` ends. */
function graphemeEnd(text, from) {
  let code = text.codePointAt(from), at = from + (code > 0xffff ? 2 : 1);
  if (at < text.length && code < 0x300 && code !== 13 && code !== 0xa9 && code !== 0xae) { const next = text.charCodeAt(at); if (next < 0x300) return at; }
  if (code === 13 && text[at] === '\n') return at + 1;
  const first = String.fromCodePoint(code);
  if (isControl.test(first)) return at;
  let picture = isPicture.test(first), consonant = isConsonant.test(first), prepended = isPrepended.test(first), regional = isRegional(code) ? 1 : 0;
  // a picture and a joiner have come, or a consonant and a linker
  let joined = false, linked = false;
  while (at < text.length) {
    const next = text.codePointAt(at);
    if (next < 0x300 && !prepended && !joined) break;
    const c = String.fromCodePoint(next);
    if (isControl.test(c)) break;
    if (isExtend.test(c)) {
      joined = picture && c === '\u200d';
      if (c === '\u200d') picture = false; // (only the first joiner after a picture joins)
      if (isLinker.test(c)) linked = consonant; else if (c === '\u200c') linked = consonant = false;
      prepended = false; regional = 0;
    } else if (isSpacing.test(c) && !notSpacing.test(c)) {
      picture = consonant = joined = linked = prepended = false; regional = 0;
    } else {
      const h = hangul(code), k = hangul(next), syllable = h === 1 ? k === 1 || k === 2 || k >= 4 : h === 2 || h === 4 ? k === 2 || k === 3 : h !== 0 && k === 3;
      const pictured = isPicture.test(c), consonantal = isConsonant.test(c), flag = isRegional(next);
      if (!prepended && !syllable && !(joined && pictured) && !(linked && consonantal) && !(regional === 1 && flag)) break;
      picture = pictured; consonant = consonantal; prepended = isPrepended.test(c); regional = flag ? regional + 1 : 0;
      joined = linked = false;
    }
    code = next;
    at += c.length;
  }
  return at;
}

// ---- words

const ideograph = /^[\p{Script=Han}\p{Script=Hiragana}]$/u;
/** The class of a character for finding words. */
function wordClass(c) {
  if (/^[a-zA-Z]$/.test(c)) return 'letter';
  if (/^[0-9]$/.test(c)) return 'digit';
  switch (c) {
    case '\r': case '\n': case '\v': case '\f': case '\u0085': case '\u2028': case '\u2029': return 'newline';
    case "'": return 'quote'; case '"': return 'double';
    case '.': case '\u2018': case '\u2019': case '\u2024': case '\ufe52': case '\uff07': case '\uff0e': return 'both';
    case ':': case '\u00b7': case '\u0387': case '\u055f': case '\u05f4': case '\u2027': case '\ufe13': case '\ufe55': case '\uff1a': return 'midletter';
    case ',': case ';': case '\u037e': case '\u0589': case '\u060c': case '\u060d': case '\u066c': case '\u07f8': case '\u2044': case '\ufe10': case '\ufe14': case '\ufe50': case '\ufe54': case '\uff0c': case '\uff1b': return 'midnumber';
    case '\u200d': return 'joiner';
    default:
  }
  if (/^[\p{Grapheme_Extend}\p{Mc}\p{Emoji_Modifier}]$/u.test(c) || (/^\p{Cf}$/u.test(c) && c !== '\u200b')) return 'extend';
  if (/^\p{Pc}$/u.test(c) || c === '\u202f') return 'joinnumber';
  if (/^\p{Nd}$/u.test(c)) return 'digit';
  if (/^\p{Script=Katakana}$/u.test(c) || (c >= '\u3031' && c <= '\u3035') || c === '\u309b' || c === '\u309c' || c === '\u30a0' || c === '\u30fc' || c === '\uff70') return 'katakana';
  if (ideograph.test(c)) return 'ideograph';
  if (/^[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]$/u.test(c) && /^\p{L}$/u.test(c)) return 'complex';
  if (/^\p{Script=Hebrew}$/u.test(c) && /^\p{L}$/u.test(c)) return 'hebrew';
  if (/^\p{Alphabetic}$/u.test(c)) return 'letter';
  if (isRegional(c.codePointAt(0))) return 'regional';
  if (/^\p{Zs}$/u.test(c) && c !== '\u00a0' && c !== '\u2007') return 'space';
  return isPicture.test(c) ? 'picture' : 'other';
}
const isLetter = (k) => k === 'letter' || k === 'hebrew', isIdeographic = (k) => k === 'ideograph' || k === 'complex';
/** The words of a text: [end, isWordLike] of each. Chinese, Japanese and Thai words are runs of one script, as there is no dictionary. */
function words(text) {
  const chars = [...text], ends = [], out = [];
  let at = 0;
  for (const c of chars) ends.push(at += c.length);
  const kinds = chars.map(wordClass), skips = (k) => k === 'extend' || k === 'joiner', after = (i) => { i++; while (i < kinds.length && skips(kinds[i])) i++; return i; };
  for (let i = 0; i < chars.length;) {
    const start = i;
    let kind = kinds[i], like = isLetter(kind) || kind === 'digit' || kind === 'katakana' || isIdeographic(kind);
    if (kind === 'newline') i += chars[i] === '\r' && chars[i + 1] === '\n' ? 2 : 1;
    else if (kind === 'space') { while (i < chars.length && kinds[i] === 'space') i++; i = after(i - 1); } else {
      i = after(i);
      let regional = kind === 'regional' ? 1 : 0;
      for (;;) {
        const next = kinds[i];
        if (next === undefined) break;
        const beyond = kinds[after(i)];
        if (kinds[i - 1] === 'joiner' && isPicture.test(chars[i])) { i = after(i); kind = next; continue; }
        let take = 0;
        if ((isLetter(kind) || kind === 'digit') && (isLetter(next) || next === 'digit')) take = 1;
        else if (isLetter(kind) && isLetter(beyond) && (next === 'midletter' || next === 'both' || next === 'quote')) take = 2;
        else if (kind === 'hebrew' && next === 'quote') take = 1;
        else if (kind === 'hebrew' && next === 'double' && beyond === 'hebrew') take = 2;
        else if (kind === 'digit' && beyond === 'digit' && (next === 'midnumber' || next === 'both' || next === 'quote')) take = 2;
        else if (kind === 'katakana' && next === 'katakana') take = 1;
        else if (isIdeographic(kind) && next === kind) take = 1;
        else if (next === 'joinnumber' && (isLetter(kind) || kind === 'digit' || kind === 'katakana' || kind === 'joinnumber')) take = 1;
        else if (kind === 'joinnumber' && (isLetter(next) || next === 'digit' || next === 'katakana')) { take = 1; like = true; } else if (kind === 'regional' && next === 'regional' && regional === 1) { take = 1; regional = 2; }
        if (take === 0) break;
        if (take === 2) i = after(i);
        kind = kinds[i];
        i = after(i);
      }
    }
    out.push([start === 0 ? 0 : ends[start - 1], ends[i - 1], like]);
  }
  return out;
}

// ---- sentences

/** The sentences of a text: [start, end] of each. */
function sentences(text) {
  const chars = [...text], ends = [], out = [];
  let at = 0, start = 0;
  for (const c of chars) ends.push(at += c.length);
  const cut = (i) => { out.push([start, ends[i - 1]]); start = ends[i - 1]; }, skip = (i, test) => { while (i < chars.length && test.test(chars[i])) i++; return i; };
  const extend = /^[\p{Grapheme_Extend}\p{Mc}\p{Cf}]$/u, close = /^[\p{Ps}\p{Pe}\p{Pi}\p{Pf}'"\p{Grapheme_Extend}\p{Mc}\p{Cf}]$/u, space = /^[\p{Zs}\t\v\f\p{Grapheme_Extend}\p{Cf}]$/u, stop = /^\p{Sentence_Terminal}$/u;
  const dot = /^[.\u2024\ufe52\uff0e]$/, going = /^[-,:;\u055d\u060c\u060d\u07f8\u1802\u1808\u2013\u2014\u3001\ufe10\ufe11\ufe13\ufe31\ufe32\ufe50\ufe51\ufe55\ufe58\ufe63\uff0c\uff0d\uff1a\uff64]$/;
  for (let i = 0; i < chars.length;) {
    const c = chars[i];
    if (/^[\r\n\u0085\u2028\u2029]$/.test(c)) { i += c === '\r' && chars[i + 1] === '\n' ? 2 : 1; cut(i); continue; }
    if (!stop.test(c) && !dot.test(c)) { i++; continue; }
    const before = chars[i - 1];
    let ended = !dot.test(c);
    i = skip(i + 1, extend);
    while (i < chars.length && (stop.test(chars[i]) || dot.test(chars[i]))) { ended = !dot.test(chars[i]); i = skip(i + 1, extend); }
    if (!ended && i < chars.length) {
      if (/^\p{Nd}$/u.test(chars[i])) continue;
      if (before !== undefined && /^[\p{Lu}\p{Ll}]$/u.test(before) && /^\p{Lu}$/u.test(chars[i])) continue;
    }
    i = skip(i, close);
    const spaced = skip(i, space);
    if (!ended) { // a dot does not end a sentence if a small letter follows
      let j = spaced;
      while (j < chars.length && !/^[\p{L}\r\n\u0085\u2028\u2029]$/u.test(chars[j]) && !stop.test(chars[j]) && !dot.test(chars[j])) j++;
      if (j < chars.length && /^\p{Ll}$/u.test(chars[j])) { i = spaced; continue; }
    }
    if (spaced < chars.length && (going.test(chars[spaced]) || stop.test(chars[spaced]) || dot.test(chars[spaced]))) { i = spaced; continue; }
    i = spaced;
    if (/^[\r\n\u0085\u2028\u2029]$/.test(chars[i])) i += chars[i] === '\r' && chars[i + 1] === '\n' ? 2 : 1;
    if (i < chars.length || start < text.length) cut(i);
  }
  if (start < text.length) out.push([start, text.length]);
  return out;
}

class Segmenter {
  constructor(locales = undefined, options = undefined) {
    const s = { __proto__: null, kind: 'Segmenter' }, requested = canonicalizeList(locales, 'Intl.Segmenter');
    options = optionsObject(options);
    getOption(options, 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
    s.locale = resolveLocale('Segmenter', requested).locale;
    s.granularity = getOption(options, 'granularity', 'string', ['grapheme', 'word', 'sentence'], 'grapheme');
    adopt(this, new.target, Segmenter, s);
  }
}
/** The segment that begins at `from`: [end, isWordLike]. */
function* segmentsOf(s) {
  const { text, granularity } = s;
  if (granularity === 'grapheme') { for (let at = 0; at < text.length;) { const end = graphemeEnd(text, at); yield [at, end]; at = end; } } else yield* (s.list ??= granularity === 'word' ? words(text) : sentences(text));
}
const dataOf = (s, [from, to, like]) => { const out = { segment: s.text.slice(from, to), index: from, input: s.text }; if (s.granularity === 'word') out.isWordLike = like; return out; };
/** As slotsOf(), for objects whose classes have no name. */
function internals(value, kind, method) {
  const s = kinds.get(value);
  if (s?.kind !== kind) throw incompatible(method, value);
  return s;
}
const Segments = {
  containing(index) {
    const s = internals(this, 'Segments', '%Segments.prototype%.containing'), n = Math.trunc(+index) || 0;
    if (n < 0 || n >= s.text.length) return undefined;
    for (const seg of segmentsOf(s)) if (n < seg[1]) return dataOf(s, seg);
    return undefined;
  },
  [Symbol.iterator]() {
    const s = internals(this, 'Segments', '%SegmentIsPrototype%[@@iterator]'), it = Object.create(SegmentIterator);
    keep(it, { kind: 'Segment Iterator', s, inner: segmentsOf(s) });
    return it;
  },
};
const SegmentIterator = Object.create(Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())), {});
define(SegmentIterator, {
  next() { const { s, inner } = internals(this, 'Segment Iterator', '%SegmentIterator.prototype%.next'), { value, done } = inner.next(); return done ? { value: undefined, done: true } : { value: dataOf(s, value), done: false }; },
  [Symbol.toStringTag]: 'Segmenter String Iterator',
});
const segmentsPrototype = define({}, Segments);
define(Segmenter.prototype, {
  resolvedOptions() { const { locale, granularity } = slotsOf(this, 'Segmenter', 'resolvedOptions'); return { locale, granularity }; },
  segment(string) { const { granularity } = slotsOf(this, 'Segmenter', 'segment'), out = Object.create(segmentsPrototype); keep(out, { kind: 'Segments', text: `${string}`, granularity }); return out; },
  [Symbol.toStringTag]: 'Intl.Segmenter',
});
define(Segmenter, { supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf('Segmenter', locales, options); } });
module.exports = { Segmenter };
