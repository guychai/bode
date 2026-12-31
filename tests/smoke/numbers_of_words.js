// Calculations and comparisons with texts, booleans, null and undefined, which become numbers first: each operator and all pairs, in code that has seen only one pair, and then gets the others
'use strict';
const assert = require('node:assert');
const values = ['1', '2', '10', '9', '', ' 7 ', '-3', '1.5', '0x10', '1e3', 'abc', '-0', 'Infinity', 'NaN', true, false, null, undefined, 0, -0, 1, 2, 9, 1.5, -7, NaN, 2 ** 31, 2 ** 40, 'true', 'null'];
const num = (x) => Number(x), text = (x) => typeof x === 'string';
// what each operator means, by plain steps on numbers and texts
const loose = (x, y) => {
  if (x == null || y == null) return x === y || (x === null && y === undefined) || (x === undefined && y === null);
  return text(x) && text(y) ? x === y : num(x) === num(y);
};
const order = (x, y) => { // -1, 0, 1, or NaN
  if (text(x) && text(y)) { const [p, q] = [x, y].map((s) => Array.from(s, (c) => c.charCodeAt(0))); for (let i = 0; i < p.length && i < q.length; i++) if (p[i] !== q[i]) return p[i] - q[i]; return p.length - q.length; }
  const p = num(x), q = num(y); return p === q ? 0 : p - q;
};
const operators = {
  '-': (x, y) => num(x) - num(y), '*': (x, y) => num(x) * num(y), '/': (x, y) => num(x) / num(y), '%': (x, y) => num(x) % num(y),
  '&': (x, y) => num(x) & num(y), '|': (x, y) => num(x) | num(y), '^': (x, y) => num(x) ^ num(y), '<<': (x, y) => num(x) << num(y), '>>': (x, y) => num(x) >> num(y), '>>>': (x, y) => num(x) >>> num(y),
  '<': (x, y) => order(x, y) < 0, '>': (x, y) => order(x, y) > 0, '<=': (x, y) => order(x, y) <= 0, '>=': (x, y) => order(x, y) >= 0,
  '==': loose, '!=': (x, y) => !loose(x, y), '===': (x, y) => typeof x === typeof y && x === y, '!==': (x, y) => !(typeof x === typeof y && x === y),
  '+': (x, y) => (text(x) || text(y) ? [x, y].map((v) => (v === null ? 'null' : v === undefined ? 'undefined' : text(v) ? v : v.toString())).join('') : num(x) + num(y)),
};
for (const [op, wanted] of Object.entries(operators)) {
  const table = values.map((x) => values.map((y) => wanted(x, y)));
  const check = (f, i, j) => { const r = f(values[i], values[j]); if (!Object.is(r, table[i][j])) assert.fail(`${JSON.stringify(values[i])} ${op} ${JSON.stringify(values[j])} is ${String(r)}, not ${String(table[i][j])}`); };
  const pairs = [[0, 20], [20, 0], [14, 20], [16, 1], [1, 1], [17, 20], [0, 14], [7, 23], [20, 21], [10, 20]]; // which one it knows
  for (const [a, b] of pairs) {
    const f = new Function('x', 'y', `return x ${op} y`), branch = new Function('x', 'y', `if (x ${op} y) return 1; return 0`), fixed = new Function('x', `return x ${op} 1`), other = new Function('y', `return '2' ${op} y`);
    const more = (i, j) => { check(f, i, j); if (branch(values[i], values[j]) !== (table[i][j] ? 1 : 0)) assert.fail(`if (${JSON.stringify(values[i])} ${op} ${JSON.stringify(values[j])})`); assert.ok(Object.is(fixed(values[i]), table[i][20])); assert.ok(Object.is(other(values[j]), table[1][j])); };
    for (let n = 0; n < 300; n++) { check(f, a, b); more(a, b); }
    for (let i = 0; i < values.length; i++) for (let j = 0; j < values.length; j++) more(i, j);
  }
}

// what else can stand there: objects are asked once, in order, and BigInts and symbols are no numbers
{
  const said = [], ask = (n, v) => ({ valueOf() { said.push(n); return v; } });
  const f = { less: (x, y) => x < y, times: (x, y) => x * y, same: (x, y) => x == y, and: (x, y) => x & y, sum: (x, y) => x + y };
  for (let i = 0; i < 1000; i++) { f.less('1', 2); f.times('3', 2); f.same('1', 1); f.and('7', 3); f.sum(true, 1); }
  assert.strictEqual(f.less(ask('a', '10'), ask('b', '9')), true); assert.strictEqual(f.times(ask('c', '10'), ask('d', '9')), 90); assert.strictEqual(f.same(ask('e', '1'), 1), true);
  assert.strictEqual(f.and(ask('f', '6'), ask('g', 3)), 2); assert.strictEqual(f.sum(ask('h', true), 1), 2); assert.strictEqual(f.sum(ask('i', '1'), 1), '11');
  assert.strictEqual(said.join(''), 'abcdefghi');
  for (const [name, x, y] of [['times', '3', 2n], ['times', 2n, '3'], ['and', '3', 2n], ['sum', true, 2n], ['times', '3', Symbol('s')], ['less', Symbol('s'), 1]]) assert.throws(() => f[name](x, y), TypeError);
  assert.strictEqual(f.same('1', 1n), true); assert.strictEqual(f.same(1n, 'x'), false); assert.strictEqual(f.less('1', 2n), true); assert.strictEqual(f.less(2n, '1'), false); assert.strictEqual(f.same('s', Symbol('s')), false);
}
// in a loop, inside of others, and as copies
{
  const list = ['3', '10', '2', 'x', '10'], at = (l, k) => l[k] == 10;
  let hits = 0, sum = 0, t;
  for (let i = 0; i < 5000; i++) { const s = list[i % 5]; if (at(list, i % 5)) hits++; sum += (t = s) * 1 || 0; if (t !== s) assert.fail(); let n = s; n -= 1; n++; if (s !== list[i % 5]) assert.fail(); if (n === n) sum -= n; }
  assert.deepStrictEqual([hits, sum], [2000, 0]);
}
// signs, points and digits of all lengths, against the numbers that JSON reads
{
  const f = { times: (t) => t * 1, number: (t) => Number(t), plus: (t) => +t, whole: (t) => parseInt(t, 10), minus: (t) => t - 0 };
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const digits = (n) => { let t = ''; for (let i = 0; i < n; i++) t += rnd(10); return t; };
  for (let i = 0; i < 30000; i++) {
    const a = String(rnd(4) ? rnd(9) + 1 + digits(rnd(rnd(3) ? 6 : 16)) : 0), b = digits(rnd(rnd(3) ? 5 : 17)), sign = rnd(3) ? '' : '-', t = sign + a + (b && rnd(4) ? `.${b}` : ''), n = JSON.parse(t);
    for (const k of ['times', 'number', 'plus']) if (!Object.is(f[k](t), n)) assert.fail(`${k} ${t}: ${f[k](t)}, not ${n}`);
    if (!Object.is(f.minus(t), n - 0)) assert.fail(`minus ${t}`);
    if (!Object.is(f.whole(t), Math.trunc(n)) && a.length < 16) assert.fail(`parseInt ${t}: ${f.whole(t)}`);
  }
  const odd = [['1.', 1], ['-1.', -1], ['.5', 0.5], ['-.5', -0.5], ['1.2.3', NaN], ['-', NaN], ['--1', NaN], ['-a', NaN], ['1-', NaN], ['1.5e3', 1500], ['-0', -0], ['-0.0', -0], ['0.0', 0], ['+5', 5], ['- 5', NaN], ['5 ', 5], ['1_0', NaN], ['-0x1', NaN], ['0.1', 0.1], ['1.x', NaN], ['.', NaN], ['-.', NaN], ['1..', NaN], ['-Infinity', -Infinity], ['\u0661', NaN], ['12345678901234.5', 12345678901234.5]];
  for (let k = 0; k < 40; k++) for (const [t, n] of odd) for (const g of [f.times, f.number, f.plus]) if (!Object.is(g(t), n)) assert.fail(`${JSON.stringify(t)}: ${g(t)}, not ${n}`);
  for (const [t, n] of [['-12px', -12], ['1.5', 1], ['-1.5', -1], ['-', NaN], ['-x', NaN], ['-0', -0], ['12.', 12], ['.5', NaN], ['-7.9.1', -7]]) if (!Object.is(f.whole(t), n)) assert.fail(`parseInt ${JSON.stringify(t)}: ${f.whole(t)}`);
}
