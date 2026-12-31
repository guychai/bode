'use strict';
// CLDR's rules for plurals, as tools/gen_numbers.mjs takes them from ICU. In them n is the number, i its whole part, v the count of fraction digits shown,
// f those digits, t the same without zeros at the end, and e the exponent of a compact or scientific form.
const { cardinal, ordinal, ranges } = require('internal/intl/rules');

const order = ['zero', 'one', 'two', 'few', 'many', 'other'];
/** A rule such as "n % 10 = 2..4 and n % 100 != 12..14" as a function of the numbers above. */
function compile(rule) {
  const either = rule.split(' or ').map((all) => all.split(' and ').map((one) => {
    const [, name, , modulus, sign, list] = /^(\w)( % (\d+))? (!?=) (.*)$/.exec(one);
    return { name, modulus: Number(modulus ?? 0), is: sign === '=', ranges: list.split(',').map((r) => r.split('..').map(Number)) };
  }));
  const holds = (numbers) => ({ name, modulus, is, ranges: list }) => {
    const given = numbers[name], x = modulus === 0 ? given : given % modulus;
    return (Number.isInteger(given) && list.some(([from, to = from]) => x >= from && x <= to)) === is;
  };
  return (numbers) => { const test = holds(numbers); return either.some((all) => all.every(test)); };
}
const tables = { __proto__: null, cardinal, ordinal }, found = { __proto__: null, cardinal: new Map(), ordinal: new Map() };
/** The rules of a locale: pairs of a category and a function. */
function rulesOf(tag, type) {
  let rules = found[type].get(tag);
  if (rules !== undefined) return rules;
  for (let name = tag.replaceAll('-', '_'); rules === undefined;) {
    const set = Object.keys(tables[type]).find((names) => names.split(' ').includes(name)), at = name.lastIndexOf('_');
    if (set !== undefined) rules = Object.entries(tables[type][set]).map(([category, rule]) => [category, compile(rule)]);
    else if (at === -1) rules = [];
    else name = name.slice(0, at);
  }
  found[type].set(tag, rules);
  return rules;
}
/** The category of a decimal shown with at least `places` fraction digits, times 10^exponent. */
function select(tag, d, places, exponent = 0, type = 'cardinal') {
  const rules = rulesOf(tag, type);
  if (rules.length === 0) return 'other';
  const point = d.point + exponent, int = point > 0 ? d.digits.slice(0, point).padEnd(point, '0') : '', rest = (point >= 0 ? d.digits.slice(point) : '0'.repeat(-point) + d.digits).padEnd(places - exponent, '0');
  // (ICU looks at the last 18 digits; the rules only at the last six, and whether it is 0)
  const i = int.length > 15 ? Number(int.slice(-15)) + (/[1-9]/.test(int.slice(-18, -15)) ? 1e15 : 0) : Number(int);
  const numbers = { __proto__: null, n: Number(`${int || '0'}.${rest || '0'}`), i, v: rest.length, f: Number(rest || 0), t: Number(rest.replace(/0+$/, '') || 0), e: exponent };
  for (const [category, holds] of rules) if (holds(numbers)) return category;
  return 'other';
}
/** The category of a range from a number of category `start` to one of category `end`. */
function rangeCategory(tag, start, end) {
  const language = tag.split('-')[0], set = Object.keys(ranges).find((names) => names.split(' ').includes(language));
  return set === undefined ? 'other' : ranges[set][`${start} ${end}`] ?? 'other';
}
const categories = (tag, type) => { const rules = rulesOf(tag, type); return order.filter((c) => c === 'other' || rules.some(([category]) => category === c)); };
module.exports = { select, rangeCategory, categories };
