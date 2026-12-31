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

// The classes of characters for finding words, by ICU's rules (brkitr/rules/word.txt), which are those of UAX 29 but for what a dictionary is asked about.
const CR = 1, NEWLINE = 2, SPACE = 3, EXTEND = 4, NUMBER = 5, LETTER = 6, HEBREW = 7, HANGUL = 8, KATAKANA = 9, HIRAGANA = 10, HAN = 11, IDEOGRAPH = 12, JOINER = 13, OTHER_IDEOGRAPH = 20;
const MID_LETTER = 14, MID_BOTH = 15, MID_NUMBER = 16, SINGLE = 17, DOUBLE = 18, REGIONAL = 19, PICTURE = 32;
// Above that: which dictionary has the character's words (sys.wordBreaks), plus one, 6 for one of a script that has none, or 7 for the marks of narrow Katakana, which
// only count behind characters of the first. MARK_AND_WORD is a mark that is an ideograph too, of which there is one, U+16FE4: what ends with it is like a word.
const DICTIONARY = 6, MARK_AND_WORD = 512, isAsked = (k) => k >= 1 << DICTIONARY && k < 7 << DICTIONARY;
const isComplex = /^[\u0e01-\u0e3a\u0e40-\u0e4e\u0e81\u0e82\u0e84\u0e86-\u0e8a\u0e8c-\u0ea3\u0ea5\u0ea7-\u0ebd\u0ec0-\u0ec4\u0ec6\u0ec8-\u0ece\u0edc-\u0edf\u1000-\u103f\u1050-\u108f\u109a-\u109f\u1780-\u17d3\u17d7\u17dc\u17dd\u1950-\u196d\u1970-\u1974\u1980-\u19ab\u19b0-\u19c9\u19da\u19de\u19df\u1a20-\u1a5e\u1a60-\u1a7c\u1aa0-\u1aad\ua9e0-\ua9ef\ua9fa-\ua9fe\uaa60-\uaac2\uaadb-\uaadf\u{11700}-\u{1171a}\u{1171d}-\u{1172b}\u{1173a}\u{1173b}\u{1173f}-\u{11746}]$/u;
const isMarking = /^[\p{Grapheme_Extend}\p{Mc}\p{Emoji_Modifier}]$/u, isFormat = /^\p{Cf}$/u, isCommon = /^\p{Script=Common}$/u, isLetterToo = /^[\u00b8\u02c2-\u02c5\u02d2-\u02d7\u02de\u02df\u02e5-\u02eb\u02ed\u02ef-\u02ff\u055a-\u055c\u055e\u058a\u05f3\u070f\ua708-\ua716\ua720\ua721\ua789\ua78a\uab5b]$/u;
const scripts = [/^\p{Script=Thai}$/u, /^\p{Script=Lao}$/u, /^\p{Script=Khmer}$/u, /^\p{Script=Myanmar}$/u];
function classOf(code) {
  const c = String.fromCodePoint(code), picture = isPicture.test(c) ? PICTURE : 0;
  switch (c) {
    case '\r': return CR;
    case '\n': case '\v': case '\f': case '\u0085': case '\u2028': case '\u2029': return NEWLINE;
    case "'": return SINGLE;
    case '"': return DOUBLE;
    case '.': case '\u2018': case '\u2019': case '\u2024': case '\ufe52': case '\uff07': case '\uff0e': return MID_BOTH;
    case ':': case '\u00b7': case '\u0387': case '\u055f': case '\u05f4': case '\u2027': case '\ufe13': case '\ufe55': case '\uff1a': return MID_LETTER;
    case ',': case ';': case '\u037e': case '\u0589': case '\u060c': case '\u060d': case '\u066c': case '\u07f8': case '\u2044': case '\ufe50': case '\ufe54': case '\uff0c': case '\uff1b': return MID_NUMBER;
    default:
  }
  const n = isComplex.test(c) ? scripts.findIndex((r) => r.test(c)) : -1, dictionary = isComplex.test(c) ? (n < 0 ? 6 : n + 2) << DICTIONARY : 0;
  if (/^\p{Script=Han}$/u.test(c)) return (/^\p{Ideographic}$/u.test(c) ? IDEOGRAPH : HAN) | (1 << DICTIONARY) | picture;
  if ((isPrepended.test(c) && isFormat.test(c) && c !== '\u070f') || c === '\u066b') return NUMBER;
  if (c === '\u070f') return LETTER;
  if (isMarking.test(c) || (isFormat.test(c) && c !== '\u200b')) return EXTEND | dictionary | (c === '\uff9e' || c === '\uff9f' ? 7 << DICTIONARY : 0) | (/^\p{Ideographic}$/u.test(c) ? MARK_AND_WORD : 0);
  if (dictionary !== 0) return LETTER | dictionary;
  if (/^\p{Script=Katakana}$/u.test(c) || c === '\u30fc' || c === '\uff70') return KATAKANA | (1 << DICTIONARY) | picture;
  if (/^[\u3031-\u3035\u309b\u309c\u30a0]$/.test(c)) return KATAKANA | (6 << DICTIONARY);
  if (/^\p{Script=Hiragana}$/u.test(c)) return HIRAGANA | (1 << DICTIONARY) | picture;
  if (code >= 0xac00 && code <= 0xd7a3) return HANGUL | (6 << DICTIONARY);
  if (/^\p{Pc}$/u.test(c) || c === '\u202f') return JOINER;
  if (/^\p{Nd}$/u.test(c)) return NUMBER;
  if (/^\p{Ideographic}$/u.test(c)) return OTHER_IDEOGRAPH;
  if (/^\p{Script=Hebrew}$/u.test(c) && /^\p{L}$/u.test(c)) return HEBREW;
  if (/^\p{Alphabetic}$/u.test(c) || isLetterToo.test(c)) return LETTER | picture;
  if (isRegional(code)) return REGIONAL;
  if (/^\p{Zs}$/u.test(c) && c !== '\u00a0' && c !== '\u2007') return SPACE;
  return picture;
}
const classes = new Map();
/** The class of the character at `at`, or -1 at the end. */
function classAt(text, at) {
  if (at >= text.length) return -1;
  const code = text.codePointAt(at);
  let k = classes.get(code);
  if (k === undefined) classes.set(code, k = classOf(code));
  return k;
}
const after = (text, at) => at + (text.codePointAt(at) > 0xffff ? 2 : 1);
/** Behind the marks at `at`, which belong to what is before them. */
function skipMarks(text, at) { while (at < text.length && (classAt(text, at) & 31) === EXTEND) at = after(text, at); return at; }
const isLetter = (k) => k === LETTER || k === HEBREW, isJapanese = (k) => k >= KATAKANA && k <= IDEOGRAPH;
/** What the rules take for one word: [end, isWordLike, whether dictionaries have to look at it]. */
function wordEnd(text, start) {
  let k = classAt(text, start), at = after(text, start), last = k & 31, asked = isAsked(k), count = 1;
  if (last === CR) return [text[at] === '\n' ? at + 1 : at, false, false];
  if (last === NEWLINE) return [at, false, false];
  // whether a rule has joined the last character that is no mark to the one before; and whether marks came after it
  let joined = false, marked = false, ideograph = (k & MARK_AND_WORD) !== 0;
  for (;;) {
    let next = at;
    for (; next < text.length && ((k = classAt(text, next)) & 31) === EXTEND; next = after(text, next)) { if (isAsked(k)) asked = true; if (k & MARK_AND_WORD) ideograph = true; }
    marked = next > at;
    at = next;
    if (at >= text.length) break;
    k = classAt(text, at);
    let n = k & 31, to = after(text, at);
    if (k & PICTURE && text[at - 1] === '\u200d') joined = false;
    else if ((isLetter(last) || last === NUMBER) && (isLetter(n) || n === NUMBER)) joined = true;
    else if ((last === KATAKANA && n === KATAKANA) || (!marked && ((isJapanese(last) && isJapanese(n)) || (last === HANGUL && n === HANGUL)))) joined = true;
    else if ((n === JOINER && (isLetter(last) || last === NUMBER || last === KATAKANA || last === JOINER)) || (last === JOINER && (isLetter(n) || n === NUMBER || n === KATAKANA))) joined = true;
    else if (last === SPACE && n === SPACE && !marked) joined = true;
    else if (last === REGIONAL && n === REGIONAL && count === 1) joined = true;
    else {
      // what is only joined when the right thing follows
      const then = skipMarks(text, to), far = classAt(text, then), m = far < 0 ? -1 : far & 31;
      if ((isLetter(last) && isLetter(m) && (n === MID_LETTER || n === MID_BOTH || n === SINGLE)) || (last === HEBREW && n === DOUBLE && m === HEBREW) || (last === NUMBER && m === NUMBER && (n === MID_NUMBER || n === MID_BOTH || n === SINGLE))) {
        for (let i = to; i < then; i = after(text, i)) if (isAsked(classAt(text, i))) asked = true;
        k = far; n = m; to = after(text, then); joined = true;
      } else if (last === HEBREW && n === SINGLE) joined = true;
      else break;
    }
    if (isAsked(k)) asked = true;
    last = n; at = to; count++; ideograph = false;
  }
  const like = ideograph || last === NUMBER || isLetter(last) || last === KATAKANA || last === HIRAGANA || last === IDEOGRAPH || last === OTHER_IDEOGRAPH || (!marked && (last === HANGUL || (joined && (last === HAN || last === JOINER || last === SINGLE))));
  return [at, like, asked];
}
/**
 * Where words begin in text[from..to], which has characters of a dictionary: at least somewhere in it. `seen` is what ICU keeps while it goes through a text: whether the
 * dictionary for Chinese and Japanese was asked, and whether the last character without a dictionary was of no script, as \u3031. Such a one takes all of no script behind
 * it along, with the sign for long vowels, and until that dictionary is asked, these signs begin no words of it either.
 */
function* breaksIn(text, from, to, seen) {
  for (let at = from; at < to;) {
    const kind = classAt(text, at) >> DICTIONARY;
    let end = after(text, at);
    if (kind === 0 || kind > 6) { at = end; continue; }
    if (kind === 6 || (seen.common && !seen.asked && isCommon.test(text[at]))) {
      seen.common = isCommon.test(text[at]);
      if (seen.common) while (end < to && isCommon.test(String.fromCodePoint(text.codePointAt(end)))) end = after(text, end);
      at = end;
      continue;
    }
    if (kind === 1) seen.asked = true;
    for (let k; end < to && ((k = classAt(text, end) >> DICTIONARY) === kind || (kind === 1 && k === 7)); end = after(text, end));
    const run = text.slice(at, end), plain = kind === 1 ? run.normalize('NFKC') : run;
    if (plain === run) for (const b of sys.wordBreaks(run, kind - 1) ?? []) yield at + b;
    else {
      // The dictionary has only the usual forms. A place inside of what one character became is the beginning of that character.
      const starts = [];
      let whole = '';
      for (const { 0: piece, index } of run.matchAll(/[^][\uff9e\uff9f]*/gu)) { const p = piece.normalize('NFKC'); for (let i = 0; i < p.length; i++) starts.push(at + index); whole += p; }
      let last = at;
      for (const b of sys.wordBreaks(whole, 0) ?? []) if (starts[b] > last) yield last = starts[b];
    }
    at = end;
  }
}
/** The words of a text: [start, end, isWordLike] of each. */
function words(text) {
  const out = [], seen = { asked: false, common: false };
  for (let start = 0; start < text.length;) {
    const [end, like, asked] = wordEnd(text, start);
    if (asked && end - start > 1) for (const b of breaksIn(text, start, end, seen)) { out.push([start, b, like]); start = b; }
    out.push([start, end, like]);
    start = end;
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
  if (granularity === 'grapheme' && s.list === undefined) { for (let at = 0; at < text.length;) { const end = graphemeEnd(text, at); yield [at, end]; at = end; } } else yield* (s.list ??= granularity === 'word' ? words(text) : sentences(text));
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
    // (the whole text is taken apart once, however often this is asked)
    const list = s.list ??= [...segmentsOf(s)];
    let low = 0, high = list.length - 1;
    while (low < high) { const middle = (low + high) >> 1; if (n < list[middle][1]) high = middle; else low = middle + 1; }
    return dataOf(s, list[low]);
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
