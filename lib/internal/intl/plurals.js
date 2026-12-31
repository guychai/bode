'use strict';
// CLDR's rules for plurals, as tools/gen_numbers.mjs takes them from ICU. In them n is the number, i its whole part, v the count of fraction digits shown,
// f those digits, t the same without zeros at the end, and e the exponent of a compact or scientific form.
const { cardinal, ordinal, ranges } = require('internal/intl/rules');

const order = ['zero', 'one', 'two', 'few', 'many', 'other'];
const NAMES = 'nivfte';
/** A condition such as "n % 10 = 2..4" as a function of the numbers above, which come in the order of NAMES. */
function condition(text) {
  const [, name, , divisor, sign, list] = /^(\w)( % (\d+))? (!?=) (.*)$/.exec(text);
  const at = NAMES.indexOf(name), modulus = Number(divisor ?? 0), is = sign === '=', ranges = list.split(',').map((r) => r.split('..').map(Number)), [[first, last = first]] = ranges;
  // (only n may be no whole number, and that is in no range)
  if (ranges.length === 1) return (numbers) => { const x = modulus === 0 ? numbers[at] : numbers[at] % modulus; return (x >= first && x <= last && x % 1 === 0) === is; };
  return (numbers) => { const x = modulus === 0 ? numbers[at] : numbers[at] % modulus; return (x % 1 === 0 && ranges.some(([from, to = from]) => x >= from && x <= to)) === is; };
}
function compile(rule) {
  const either = rule.split(' or ').map((all) => all.split(' and ').map(condition));
  return (numbers) => {
    next: for (let i = 0; i < either.length; i++) {
      const all = either[i];
      for (let k = 0; k < all.length; k++) if (!all[k](numbers)) continue next;
      return true;
    }
    return false;
  };
}
const tables = { __proto__: null, cardinal, ordinal }, found = { __proto__: null, cardinal: new Map(), ordinal: new Map() };
/**
 * The rules of a locale: { rules: pairs of a category and a function, small: the categories of whole numbers below 2,000, as far as they were asked for,
 * repeats: whether no more than the last three digits count from 1,000 on }.
 */
function rulesOf(tag, type = 'cardinal') {
  let own = found[type].get(tag);
  if (own !== undefined) return own;
  let texts;
  for (let name = tag.replaceAll('-', '_'); texts === undefined;) {
    const set = Object.keys(tables[type]).find((names) => names.split(' ').includes(name)), at = name.lastIndexOf('_');
    if (set !== undefined) texts = Object.entries(tables[type][set]);
    else if (at === -1) texts = [];
    else name = name.slice(0, at);
  }
  found[type].set(tag, own = { rules: texts.map(([category, rule]) => [category, compile(rule)]), small: Array(2000).fill(''), repeats: !/\d{4}/.test(texts.map(([, rule]) => rule).join(' ')) });
  return own;
}
function first({ rules }, numbers) {
  for (let i = 0; i < rules.length; i++) if (rules[i][1](numbers)) return rules[i][0];
  return 'other';
}
/** The category of a whole number from 0 to 10^15 that is shown without fraction digits. */
function selectWhole(own, n) {
  const { small } = own;
  if (n >= 2000) { if (!own.repeats) return first(own, [n, n, 0, 0, 0, 0]); n = 1000 + n % 1000; }
  const known = small[n];
  return known !== '' ? known : small[n] = first(own, [n, n, 0, 0, 0, 0]);
}
/** The category of a number by its digits before and after the point, times 10^exponent. */
function selectDigits(own, whole, rest, exponent = 0) {
  // (ICU takes the last 18 digits, as a double)
  const i = Number(whole.length > 18 ? whole.slice(-18) : whole);
  if (rest === '') return first(own, [Number(whole), i, 0, 0, 0, exponent]);
  let end = rest.length;
  while (end > 0 && rest.charCodeAt(end - 1) === 48) end--;
  return first(own, [Number(`${whole || '0'}.${rest}`), i, rest.length, Number(rest), Number(rest.slice(0, end)), exponent]);
}
/** The category of a decimal shown with at least `places` fraction digits, times 10^exponent. */
function select(own, d, places, exponent = 0) {
  if (own.rules.length === 0) return 'other';
  const point = d.point + exponent;
  return selectDigits(own, point > 0 ? d.digits.slice(0, point).padEnd(point, '0') : '', (point >= 0 ? d.digits.slice(point) : '0'.repeat(-point) + d.digits).padEnd(places - exponent, '0'), exponent);
}
/** The category of a range from a number of category `start` to one of category `end`. */
function rangeCategory(tag, start, end) {
  const language = tag.split('-')[0], set = Object.keys(ranges).find((names) => names.split(' ').includes(language));
  return set === undefined ? 'other' : ranges[set][`${start} ${end}`] ?? 'other';
}
const categories = (tag, type) => { const { rules } = rulesOf(tag, type); return order.filter((c) => c === 'other' || rules.some(([category]) => category === c)); };
module.exports = { rulesOf, select, selectWhole, selectDigits, rangeCategory, categories };
