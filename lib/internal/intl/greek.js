'use strict';
// Upper case in Greek has no accents, as ICU knows it: only a word that is nothing but ή ("or") keeps its own, and an iota or ypsilon after a letter
// that loses one gets a dialytika if it would now be read together with it.
const { apply } = Reflect, { toUpperCase } = String.prototype;
const greekLetters = /[\u0370-\u03e1\u03f0-\u03ff\u1f00-\u1fff\u2126]/;
const ACCENT = 1, DIALYTIKA = 2, OTHER = 4, IOTA = 8;
// (as in ICU, a character that does not count for case never counts as one that has it)
const ignored = /^\p{Case_Ignorable}$/u, cased = /^\p{Cased}$/u, casedNext = /\p{Case_Ignorable}*(?!\p{Case_Ignorable})\p{Cased}/uy;
const greekMarks = new Map([...'\u0300\u0301\u0302\u0303\u0311\u0342'].map((c) => [c, ACCENT]).concat([...'\u0304\u0306\u0313\u0314\u0343'].map((c) => [c, OTHER]), [['\u0308', DIALYTIKA], ['\u0344', DIALYTIKA | ACCENT], ['\u0345', IOTA]]));
module.exports = function greekUpper(text) {
  if (!greekLetters.test(text)) return apply(toUpperCase, text, []);
  let out = '', inWord = false, after = 0; // (after a vowel whose accent went: 1 if it was one character with it, 2 if not)
  for (let i = 0; i < text.length;) {
    const c = String.fromCodePoint(text.codePointAt(i)), inside = inWord;
    i += c.length;
    if (!ignored.test(c)) inWord = cased.test(c);
    const [base, ...own] = greekLetters.test(c) ? c.normalize('NFD') : ' ';
    let letter = apply(toUpperCase, base, []);
    if (!/^[\p{Lu}\u037a\u03fc]$/u.test(letter)) { out += apply(toUpperCase, c, []); after = 0; continue; }
    let all = 0, iotas = 0;
    const vowel = 'ΑΕΗΙΟΥΩ'.includes(letter), more = after > 0 && (letter === 'Ι' || letter === 'Υ'), was = after;
    for (const m of own) { all |= greekMarks.get(m) ?? 0; if (m === '\u0345') iotas++; }
    const accented = (all & ACCENT) !== 0, joined = (all & DIALYTIKA) !== 0 || (more && was === 1);
    for (let m; i < text.length && (m = greekMarks.get(text[i])) !== undefined; i++) { all |= m; if (m === IOTA) iotas++; }
    const dialytika = more || (all & DIALYTIKA) !== 0;
    after = vowel && (all & ACCENT) !== 0 && !dialytika ? (accented ? 1 : 2) : 0;
    if (letter === 'Η' && (all & ACCENT) !== 0 && iotas === 0 && !inside && (casedNext.lastIndex = i, !casedNext.test(text))) letter = `${accented ? '\u0389' : 'Η'}${dialytika ? '\u0308' : ''}${accented ? '' : '\u0301'}`;
    else if (dialytika) letter = joined && letter === 'Ι' ? '\u03aa' : joined && letter === 'Υ' ? '\u03ab' : `${letter}\u0308`;
    out += letter + 'Ι'.repeat(iotas);
  }
  return out;
};
