// parseFloat, isFinite, Object.is and text.concat(...) in machine code: the usual cases in place, all others as the interpreter does them.
'use strict';
const assert = require('node:assert');
const show = (v) => (Object.is(v, -0) ? '-0' : typeof v === 'symbol' ? v.toString() : typeof v + ':' + String(v));

/** Runs `f` on all inputs often, first the usual ones alone, then all of them mixed, and compares with what a call without machine code said at first. */
function check(name, f, usual, others) {
  const attempt = (args) => { try { return show(f(...args)); } catch (e) { return `${e.name}: ${e.message}`; } };
  const all = [...usual, ...others], want = all.map((args) => attempt(args));
  for (const [list, times] of [[usual, 6000], [all, 6000], [usual, 2000]]) {
    for (let i = 0; i < times; i++) {
      const k = i % list.length, got = attempt(list[k]);
      if (got !== want[k]) assert.fail(`${name}(${list[k].map(show).join(', ')}) in round ${i}: ${got}, not ${want[k]}`);
    }
  }
  return want.join(' ').replaceAll('number:', '');
}

const texts = ['1.5', '2', '12.5px', '-3.25', '-0', '0x10', '1_000', '1.2.3', '1.', '100%', '7.50', '0.1', '-12.75em', '123456789012345', '1.a', '9-8', '10,5'];
const odd = ['', ' 12', '.5', '-.5', '+1', 'px', '-', '-x', 'Infinity', '-Infinity', 'Infinit', 'infinity', 'NaN', '1e3', '1E3x', '1ex', '1.5e-7', '1234567890123456789', '0.12345678901234567', '\ufeff3', '5\u00e9', '3\ud83d', 'e5', '1..2', '--1', '1n'];
const one = (list) => list.map((x) => [x]);
assert.strictEqual(check('parseFloat', (x) => parseFloat(x), one(texts), one(odd)),
  '1.5 2 12.5 -3.25 -0 0 1 1.2 1 100 7.5 0.1 -12.75 123456789012345 1 9 10 NaN 12 0.5 -0.5 1 NaN NaN NaN Infinity -Infinity NaN NaN NaN 1000 1000 1 1.5e-7 1234567890123456800 0.12345678901234566 3 5 3 NaN 1 NaN 1');
const numbers = [1, -7, 1.5, -0, 0, 1e21, 1e-7, NaN, Infinity, -Infinity, 2 ** 53, 5e-324];
assert.strictEqual(check('parseFloat', (x) => parseFloat(x), one(numbers), one([null, undefined, true, '4', 5n, {}, [6.5], Symbol('s')])),
  '1 -7 1.5 0 0 1e+21 1e-7 NaN Infinity -Infinity 9007199254740992 5e-324 NaN NaN NaN 4 5 NaN 6.5 TypeError: Cannot convert a Symbol value to a string');
assert.strictEqual(check('isFinite', (x) => isFinite(x), one(numbers), one([null, undefined, true, '4', 'x', '', [6], {}, 5n])).replaceAll('boolean:', ''),
  'true true true true true true true false false false true true true false true true false true true false TypeError: Cannot convert a BigInt value to a number');

// Object.is: pairs of all kinds, first of one kind and then of all
const o = {}, s = Symbol('x'), kinds = [0, -0, 1, 1.5, NaN, Number.parseFloat('no'), -NaN, new Float64Array(new BigUint64Array([0xfff8000000000123n]).buffer)[0], 'a', 'ab'.slice(0, 1), '', true, false, null, undefined, o, {}, s, Symbol('x'), 5n, 5n, 6n, check];
const same = (a, b) => (a === b ? a !== 0 || 1 / a === 1 / b : a !== a && b !== b);
const is = (a, b) => Object.is(a, b);
for (const group of [kinds.slice(0, 8), kinds.slice(8, 11), kinds.slice(11, 13), kinds.slice(15, 17), kinds]) {
  for (let round = 0; round < 60; round++) for (const a of group) for (const b of group) if (is(a, b) !== same(a, b)) assert.fail(`Object.is(${show(a)}, ${show(b)})`);
}
const states = [(v) => Object.is(v, undefined), (v) => Object.is(v, -0), (v) => Object.is(v, NaN), (v) => Object.is(v, 'a'), (v) => Object.is(null, v), (v) => Object.is(v, s)];
for (const [i, f] of states.entries()) { const v = [undefined, -0, NaN, 'a', null, s][i]; for (let j = 0; j < 9000; j++) { const x = kinds[j % 3000 < 1500 ? 15 : j % kinds.length]; if (f(x) !== same(x, v)) assert.fail(`${f} of ${show(x)}`); } }

// text.concat, as compilers write templates
const joined = [
  [(a, b) => 'a'.concat(a, 'b').concat(b), (a, b) => 'a' + String(a) + 'b' + String(b)],
  [(a, b) => ''.concat(a, ':').concat(b, '/').concat(a, b, '!', a, b, '?', 1, true), (a, b) => `${String(a)}:${String(b)}/${String(a)}${String(b)}!${String(a)}${String(b)}?1true`],
  [(a, b) => String(a).concat(b), (a, b) => String(a) + String(b)],
  [(a) => 'x'.concat(null, a, undefined, false), (a) => `xnull${String(a)}undefinedfalse`],
];
const values = [1, -5, 1234567, 'text', '', true, false, null, undefined, 1.5, -0, NaN, 1e21, 10n, [1, 2], { toString: () => 'own' }, 'long text '.repeat(20), '\u00e9\ud83d\ude00'];
for (const [f, g] of joined) {
  for (const few of [2, 5, values.length]) for (let i = 0; i < 4000; i++) { const a = values[i % few], b = values[(i * 7 + 1) % few], r = f(a, b); if (r !== g(a, b)) assert.fail(`${f}: ${r}`); }
}
assert.throws(() => 'a'.concat(s), { name: 'TypeError', message: 'Cannot convert a Symbol value to a string' });
{
  // the order in which they become texts, and a method that a program has replaced
  const seen = [], of = (n) => ({ toString() { seen.push(n); return n; } }), f = (a, b) => 'k'.concat(a, b);
  for (let i = 0; i < 3000; i++) f(i, i);
  assert.strictEqual(f(of('p'), of('q')), 'kpq'); assert.strictEqual(seen.join(), 'p,q');
  const { concat } = String.prototype, { is: was } = Object;
  String.prototype.concat = () => 'mine'; Object.is = () => 'is mine';
  assert.strictEqual(f(1, 2), 'mine'); assert.strictEqual(is(1, 1), 'is mine');
  String.prototype.concat = concat; Object.is = was;
  assert.strictEqual(f(1, 2), 'k12'); assert.strictEqual(is(1, 1), true);
}
console.log('natives_mixed: ok');
