// Where characters (graphemes) end, by all rules of UAX 29: what stands before (prepended marks), Hangul, joined pictures, flags, conjuncts of Indic scripts.
'use strict';
const s = new Intl.Segmenter('en'), show = (t) => [...s.segment(t)].map((x) => [...x.segment].map((c) => c.codePointAt(0).toString(16)).join('+')).join(' ');
for (const t of ['\u0600a', '\u0600\u4e00', '\u0600\u0600\u0301', '\u06dd1', '\u{110bd}\u4e00', '\u0600\r\n', '\u0600', '\u0d4e\u0d15', '\u{11a84}\u{1f600}', 'a\u0e33', '\u0eb3', 'a\u202eb\ufff9\u0301', '\u{13430}\u0301',
  '\u{1f469}\u200d\u{1f4bb}', '\u{1f469}\u200d\u200d\u{1f4bb}', '\u{1f469}\u0301\u200d\u{1f4bb}', '\u{1f441}\ufe0f\u200d\u00a9', '\u{1f1e9}\u{1f1ea}\u{1f1eb}\u{1f1f7}\u{1f1e9}', '\u{1f1e9}\u0301\u{1f1ea}', '\u0600\u{1f1e9}\u{1f1ea}\u{1f1eb}',
  '\u1100\u1161\u11a8', '\uac00\u11a8\u11a8', '\uac01\u1161', '\u1100\u0301\u1161', '\u1100\u{16d63}', '\u{16d67}\u{16d68}',
  '\u0915\u094d\u0937', '\u0915\u094d\u200d\u0937', '\u0915\u200c\u094d\u0937', '\u0915\u093e\u094d\u0937', '\u0915\u0301\u094d\u0937\u094d\u0915', '\u1000\u1039\u1001', '\u1780\u17d2\u1781', '\u1b13\u1b44\u1b14', '\u{11380}\u{113d0}\u{11380}', '\u{1f600}\u094d\u0915'])
  console.log(show(t));
// all pairs and triples of one character for each class
const one = ['a', '\r', '\n', '\u0085', '\u0301', '\u200d', '\u200c', '\u0600', '\u0903', '\u{1f1e9}', '\u1100', '\u1161', '\u11a8', '\uac00', '\uac01', '\u00a9', '\u{1f600}', '\u{1f3fb}', '\u0915', '\u094d', '\u0e33', '\u102b'];
let h = 0; const add = (t) => { let at = 0; for (const x of s.segment(t)) at = at * 31 + x.index; h = (Math.imul(h, 16777619) ^ at) >>> 0; };
for (const a of one) { h = 0; for (const b of one) for (const c of one) { add(a + b + c); for (const d of ['\u{1f600}', '\u0915', '\u{1f1e9}', '\u0301']) add(a + b + c + d); } console.log(a.codePointAt(0).toString(16), h); }
