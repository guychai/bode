'use strict';
// CLDR's plural rules, each under the name of a language that has it. In the rules n is the number, i its
// whole part, v the count of fraction digits shown, f those digits, t the same without zeros at the end, e
// the exponent of a compact form.

const between = (x, a, b) => x >= a && x <= b, whole = Number.isInteger;
const isMillions = ({ i, v, e }) => (e === 0 && i !== 0 && i % 1000000 === 0 && v === 0) || e > 5;
const steps = (a, ...list) => list.includes(a);
const cardinal = {
  __proto__: null,
  en: ({ i, v }) => (i === 1 && v === 0 ? 'one' : 'other'),
  it: (o) => (o.i === 1 && o.v === 0 ? 'one' : isMillions(o) ? 'many' : 'other'),
  fr: (o) => (o.i === 0 || o.i === 1 ? 'one' : isMillions(o) ? 'many' : 'other'),
  es: (o) => (o.n === 1 ? 'one' : isMillions(o) ? 'many' : 'other'),
  tr: ({ n }) => (n === 1 ? 'one' : 'other'),
  ja: () => 'other',
  da: ({ n, i, t }) => (n === 1 || (t !== 0 && (i === 0 || i === 1)) ? 'one' : 'other'),
  pa: ({ n }) => (n === 0 || n === 1 ? 'one' : 'other'),
  hy: ({ i }) => (i === 0 || i === 1 ? 'one' : 'other'),
  hi: ({ n, i }) => (i === 0 || n === 1 ? 'one' : 'other'),
  si: ({ n, i, f }) => (n === 0 || n === 1 || (i === 0 && f === 1) ? 'one' : 'other'),
  ksh: ({ n }) => (n === 0 ? 'zero' : n === 1 ? 'one' : 'other'),
  is: ({ i, t }) => ((t === 0 && i % 10 === 1 && i % 100 !== 11) || (t % 10 === 1 && t % 100 !== 11) ? 'one' : 'other'),
  fil: ({ i, v, f }) => ((v === 0 && (between(i, 1, 3) || !steps(i % 10, 4, 6, 9))) || (v !== 0 && !steps(f % 10, 4, 6, 9)) ? 'one' : 'other'),
  tzm: ({ n }) => (n === 0 || n === 1 || (whole(n) && between(n, 11, 99)) ? 'one' : 'other'),
  se: ({ n }) => (n === 1 ? 'one' : n === 2 ? 'two' : 'other'),
  pl: ({ i, v }) => { if (v !== 0) return 'other'; const a = i % 10, b = i % 100; return i === 1 ? 'one' : between(a, 2, 4) && !between(b, 12, 14) ? 'few' : 'many'; },
  cs: ({ i, v }) => (v !== 0 ? 'many' : i === 1 ? 'one' : between(i, 2, 4) ? 'few' : 'other'),
  ro: ({ n, i, v }) => (i === 1 && v === 0 ? 'one' : v !== 0 || n === 0 || (n !== 1 && between(n % 100, 1, 19)) ? 'few' : 'other'),
  hr: ({ i, v, f }) => { const a = v === 0 ? i % 10 : f % 10, b = v === 0 ? i % 100 : f % 100; return a === 1 && b !== 11 ? 'one' : between(a, 2, 4) && !between(b, 12, 14) ? 'few' : 'other'; },
  hsb: ({ i, v, f }) => { const b = v === 0 ? i % 100 : f % 100; return b === 1 ? 'one' : b === 2 ? 'two' : b === 3 || b === 4 ? 'few' : 'other'; },
  sl: ({ i, v }) => (v !== 0 ? 'few' : i % 100 === 1 ? 'one' : i % 100 === 2 ? 'two' : between(i % 100, 3, 4) ? 'few' : 'other'),
  ru: ({ i, v }) => { if (v !== 0) return 'other'; const a = i % 10, b = i % 100; return a === 1 && b !== 11 ? 'one' : between(a, 2, 4) && !between(b, 12, 14) ? 'few' : 'many'; },
  be: ({ n }) => { if (!whole(n)) return 'other'; const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? 'one' : between(a, 2, 4) && !between(b, 12, 14) ? 'few' : 'many'; },
  mk: ({ i, v, f }) => ((v === 0 && i % 10 === 1 && i % 100 !== 11) || (f % 10 === 1 && f % 100 !== 11) ? 'one' : 'other'),
  he: ({ i, v }) => ((i === 1 && v === 0) || (i === 0 && v !== 0) ? 'one' : i === 2 && v === 0 ? 'two' : 'other'),
  ar: ({ n }) => (n === 0 ? 'zero' : n === 1 ? 'one' : n === 2 ? 'two' : !whole(n) ? 'other' : between(n % 100, 3, 10) ? 'few' : between(n % 100, 11, 99) ? 'many' : 'other'),
  br: ({ n }) => {
    if (!whole(n)) return 'other';
    const a = n % 10, b = n % 100, teens = steps(Math.floor(b / 10), 1, 7, 9);
    return a === 1 && !teens ? 'one' : a === 2 && !teens ? 'two' : (a === 3 || a === 4 || a === 9) && !teens ? 'few' : n !== 0 && n % 1000000 === 0 ? 'many' : 'other';
  },
  cy: ({ n }) => ['zero', 'one', 'two', 'few', 'other', 'other', 'many'][n] ?? 'other',
  ga: ({ n }) => (n === 1 ? 'one' : n === 2 ? 'two' : !whole(n) ? 'other' : between(n, 3, 6) ? 'few' : between(n, 7, 10) ? 'many' : 'other'),
  gd: ({ n }) => (n === 1 || n === 11 ? 'one' : n === 2 || n === 12 ? 'two' : whole(n) && (between(n, 3, 10) || between(n, 13, 19)) ? 'few' : 'other'),
  gv: ({ i, v }) => (v !== 0 ? 'many' : i % 10 === 1 ? 'one' : i % 10 === 2 ? 'two' : i % 20 === 0 ? 'few' : 'other'),
  kw: ({ n }) => {
    if (n === 0) return 'zero';
    if (n === 1) return 'one';
    if (!whole(n)) return 'other';
    const b = n % 100, k = n % 100000;
    if (steps(b, 2, 22, 42, 62, 82) || (n % 1000 === 0 && (between(k, 1000, 20000) || steps(k, 40000, 60000, 80000))) || n % 1000000 === 100000) return 'two';
    return steps(b, 3, 23, 43, 63, 83) ? 'few' : steps(b, 1, 21, 41, 61, 81) ? 'many' : 'other';
  },
  lt: ({ n, f }) => { const a = n % 10, teens = between(n % 100, 11, 19); return f !== 0 ? 'many' : a === 1 && !teens ? 'one' : between(a, 2, 9) && !teens ? 'few' : 'other'; },
  lv: ({ n, v, f }) => {
    if ((whole(n) && (n % 10 === 0 || between(n % 100, 11, 19))) || (v === 2 && between(f % 100, 11, 19))) return 'zero';
    return (n % 10 === 1 && n % 100 !== 11) || (f % 10 === 1 && (v !== 2 || f % 100 !== 11)) ? 'one' : 'other';
  },
  mt: ({ n }) => (n === 1 ? 'one' : n === 2 ? 'two' : !whole(n) ? 'other' : n === 0 || between(n % 100, 3, 10) ? 'few' : between(n % 100, 11, 19) ? 'many' : 'other'),
  lag: ({ n, i }) => (n === 0 ? 'zero' : i === 0 || i === 1 ? 'one' : 'other'),
  sgs: ({ n, f }) => { const a = n % 10, b = n % 100; return n === 2 ? 'two' : f !== 0 ? 'many' : a === 1 && b !== 11 ? 'one' : between(a, 2, 9) && !between(b, 11, 19) ? 'few' : 'other'; },
  shi: ({ n, i }) => (i === 0 || n === 1 ? 'one' : whole(n) && between(n, 2, 10) ? 'few' : 'other'),
};
const ordinal = {
  __proto__: null,
  ja: () => 'other', tr: () => 'other',
  en: ({ n }) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? 'one' : a === 2 && b !== 12 ? 'two' : a === 3 && b !== 13 ? 'few' : 'other'; },
  fr: ({ n }) => (n === 1 ? 'one' : 'other'),
  it: ({ n }) => (steps(n, 8, 11, 80, 800) ? 'many' : 'other'),
  scn: ({ n }) => (n === 8 || n === 11 || (whole(n) && (between(n, 80, 89) || between(n, 800, 899))) ? 'many' : 'other'),
  sv: ({ n }) => { const a = n % 10, b = n % 100; return (a === 1 || a === 2) && b !== 11 && b !== 12 ? 'one' : 'other'; },
  hu: ({ n }) => (n === 1 || n === 5 ? 'one' : 'other'),
  ne: ({ n }) => (steps(n, 1, 2, 3, 4) ? 'one' : 'other'),
  uk: ({ n }) => (n % 10 === 3 && n % 100 !== 13 ? 'few' : 'other'),
  be: ({ n }) => { const a = n % 10, b = n % 100; return (a === 2 && b !== 12) || (a === 3 && b !== 13) ? 'few' : 'other'; },
  hi: ({ n }) => (n === 1 ? 'one' : n === 2 || n === 3 ? 'two' : n === 4 ? 'few' : n === 6 ? 'many' : 'other'),
  mr: ({ n }) => (n === 1 ? 'one' : n === 2 || n === 3 ? 'two' : n === 4 ? 'few' : 'other'),
  bn: ({ n }) => (steps(n, 1, 5, 7, 8, 9, 10) ? 'one' : n === 2 || n === 3 ? 'two' : n === 4 ? 'few' : n === 6 ? 'many' : 'other'),
  or: ({ n }) => (steps(n, 1, 5, 7, 8, 9) ? 'one' : n === 2 || n === 3 ? 'two' : n === 4 ? 'few' : n === 6 ? 'many' : 'other'),
  az: ({ i }) => { const a = i % 10, b = i % 100; return steps(a, 1, 2, 5, 7, 8) || steps(b, 20, 50, 70, 80) ? 'one' : a === 3 || a === 4 || (b === 0 && i % 1000 !== 0) ? 'few' : i === 0 || a === 6 || steps(b, 40, 60, 90) ? 'many' : 'other'; },
  blo: ({ i }) => (i === 0 ? 'zero' : i === 1 ? 'one' : between(i, 2, 6) ? 'few' : 'other'),
  ca: ({ n }) => (n === 1 || n === 3 ? 'one' : n === 2 ? 'two' : n === 4 ? 'few' : 'other'),
  cy: ({ n }) => ['zero', 'one', 'two', 'few', 'few', 'many', 'many', 'zero', 'zero', 'zero'][n] ?? 'other',
  gd: ({ n }) => (n === 1 || n === 11 ? 'one' : n === 2 || n === 12 ? 'two' : n === 3 || n === 13 ? 'few' : 'other'),
  ka: ({ i }) => { const b = i % 100; return i === 1 ? 'one' : i === 0 || between(b, 2, 20) || steps(b, 40, 60, 80) ? 'many' : 'other'; },
  kk: ({ n }) => (steps(n % 10, 6, 9) || (n % 10 === 0 && n !== 0) ? 'many' : 'other'),
  kw: ({ n }) => { const b = n % 100; return whole(n) && between(b % 20, 1, 4) && b < 85 ? 'one' : b === 5 ? 'many' : 'other'; },
  mk: ({ i }) => { const a = i % 10, b = i % 100; return a === 1 && b !== 11 ? 'one' : a === 2 && b !== 12 ? 'two' : (a === 7 || a === 8) && b !== 17 && b !== 18 ? 'many' : 'other'; },
  sq: ({ n }) => (n === 1 ? 'one' : n % 10 === 4 && n % 100 !== 14 ? 'many' : 'other'),
  tk: ({ n }) => (steps(n % 10, 6, 9) || n === 10 ? 'few' : 'other'),
};

/** A whole number for the rules, given as digits. The last ones are what counts; ICU looks at no more than 18, so that far larger ones can be 0. */
const wholeOf = (int) => (int.length <= 15 ? Number(int) : /[1-9]/.test(int.slice(-18)) ? Number(`1${int.slice(-15)}`) : 0);

/**
 * The category of a decimal shown with at least `places` fraction digits, times 10^exponent. `plurals` is what
 * the locale's data says: [cardinal categories, ordinal categories, cardinal rule, ordinal rule].
 */
function select(plurals, d, places, exponent = 0, type = 'cardinal') {
  const rule = type === 'ordinal' ? ordinal[plurals[3]] : cardinal[plurals[2]];
  const point = d.point + exponent, int = point > 0 ? d.digits.slice(0, point).padEnd(point, '0') : '', rest = (point >= 0 ? d.digits.slice(point) : '0'.repeat(-point) + d.digits).padEnd(exponent > 0 ? 0 : places, '0');
  return rule({ n: Number(`${int || '0'}.${rest || '0'}`), i: wholeOf(int), v: rest.length, f: Number(rest || 0), t: Number(rest.replace(/0+$/, '') || 0), e: exponent });
}
/** The same for a whole number from 0 to 10^15 without fraction digits. */
const selectWhole = (plurals, n, type) => (type === 'ordinal' ? ordinal[plurals[3]] : cardinal[plurals[2]])({ n, i: n, v: 0, f: 0, t: 0, e: 0 });
// CLDR's plural ranges: languages, and by what the start and the end are the category of a range, if that is not "other". (z o t f m x: zero one two few many other)
const kLetters = { z: 'zero', o: 'one', t: 'two', f: 'few', m: 'many', x: 'other' };
const ranges = new Map([
  ['ak sq az de mn nl el fa gl gsw hu it kk ky lij ml ne or sc scn sd sw ta te tk tr ug uz', 'o:xo'], ['am hy as bn fr gu hi kn mr ps pt si zu', 'o:oo'], ['da fil is pa', 'o:oo,xo'],
  ['ar', 'z:zo,zt f:ff,mf,of,tf,xf,zf m:fm,mm,om,tm,xm,zm'], ['be lt ru uk', 'o:fo,mo,oo,xo f:ff,mf,of,xf m:fm,mm,om,xm'], ['bs hr sr', 'o:fo,oo,xo f:ff,of,xf'],
  ['cs pl sk', 'o:mo,xo f:ff,mf,of,xf m:fm,mm,om,xm'], ['cy', 'o:xo,zo t:ot,xt,zt f:of,tf,xf,zf m:fm,om,tm,xm,zm'], ['ga', 'o:xo t:ot,xt f:ff,of,tf,xf m:fm,mm,om,tm,xm'],
  ['ka', 'o:ox'], ['lv', 'o:oo,xo,zo'], ['ro', 'f:ff,fo,of,xf'], ['sl', 't:ft,ot,tt,xt f:ff,fo,of,oo,tf,to,xf,xo'],
].flatMap(([languages, rules]) => languages.split(' ').map((l) => [l, rules])));
/** The category of a range from a number of category `start` to one of category `end`. */
function rangeCategory(locale, start, end) {
  const pair = (start === 'other' ? 'x' : start[0]) + (end === 'other' ? 'x' : end[0]);
  const rule = ranges.get(locale.split('-')[0])?.split(' ').find((r) => r.slice(2).split(',').includes(pair));
  return rule === undefined ? 'other' : kLetters[rule[0]];
}
const order = ['one', 'two', 'few', 'many', 'other', 'zero'];
const categories = (plurals, type) => [...plurals[type === 'ordinal' ? 1 : 0]];
module.exports = { select, selectWhole, rangeCategory, categories, order, cardinal, ordinal };
