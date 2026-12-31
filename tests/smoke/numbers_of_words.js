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
