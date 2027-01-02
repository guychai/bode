// Sums with a text in them, whose parts are put together at once: what is added as numbers before, how objects become texts, in which order, and what goes wrong in the middle.
const assert = require('assert');

const long = 'a text that is long enough to be cut from, and to be linked when something long comes behind it; '.repeat(9);
const row = (a, b, c, d) => '<li id="' + a + '">' + b + ' ' + c + ', ' + d + '</li>';
const late = (a, b, c, d) => a + b + ' = ' + c + d + '.' + a;
const second = (a, b, c) => a + '/' + b + '/' + c;
const empty = (a, b, c, d) => '' + a + b + c + d;
const last = (a, b, c, d) => a + b + c + d + ' ms';
const mixed = (a, b, c) => 'x' + a * b + (a - b) + (b + c) + -a + [a, b] + `${c}!`;
const text = (x) => (typeof x === 'object' && x !== null ? (Symbol.toPrimitive in x ? x[Symbol.toPrimitive]('default') : x instanceof Date || Array.isArray(x) ? x.toString() : x.valueOf === Object.prototype.valueOf ? x.toString() : x.valueOf()) : x);
const join = (...parts) => { let s = ''; for (const p of parts) { s = s.concat(text(p)); } return s; };
const plus = (a, b) => { const x = text(a), y = text(b); return typeof x === 'string' || typeof y === 'string' ? join(x, y) : x + y; };

const values = [0, 1, -0, 1.5, 7, 2 ** 31, NaN, 'x', '', '\u{1F600}', long, long.slice(3, 99), true, null, undefined, [1, [2]], new Date(0), { valueOf: () => 4, toString: () => 'no' },
  { toString: () => 'own' }, { [Symbol.toPrimitive]: (hint) => hint }];
for (let round = 0; round < 30; round++) {
  for (let i = 0; i < values.length; i++) {
    const a = values[i], b = values[(i + round) % values.length], c = values[(i * round) % values.length], d = values[round % values.length];
    assert.strictEqual(row(a, b, c, d), join('<li id="', a, '">', b, ' ', c, ', ', d, '</li>'));
    assert.strictEqual(late(a, b, c, d), join(plus(a, b), ' = ', c, d, '.', a));
    assert.strictEqual(second(a, b, c), join(a, '/', b, '/', c));
    assert.strictEqual(empty(a, b, c, d), join(a, b, c, d));
    assert.strictEqual(last(a, b, c, d), join(plus(plus(plus(a, b), c), d), ' ms'));
  }
}
for (let i = 0; i < 2000; i++) {
  assert.strictEqual(late(i, 2, i, 1), `${i + 2} = ${i}1.${i}`);
  assert.strictEqual(mixed(i, 3, 4), `x${i * 3}${i - 3}7${-i}${i},3${4}!`);
  assert.strictEqual(1 + 2 + 'a' + i + 1 + 2, `3a${i}12`);
}
assert.strictEqual(late(1n, 2n, 3n, 4), '3 = 34.1');

// in which order
const log = [];
const note = (name, result = name) => ({ valueOf() { log.push(name); return result; }, toString() { throw new Error('not asked'); } });
const get = (name) => { log.push(`get ${name}`); return note(name); };
const order = () => get('a') + '1' + get('b') + '2' + get('c');
const sums = () => get('a') + get('b') + '1' + get('c') + '2';
for (let i = 0; i < 300; i++) {
  log.length = 0;
  assert.strictEqual(order(), 'a1b2c');
  assert.strictEqual(sums(), 'ab1c2');
  assert.strictEqual(log.join(), 'get a,a,get b,b,get c,c,get a,get b,a,b,get c,c');
}
const fails = (x) => { log.length = 0; return '<' + get('a') + '> and <' + x + '> and <' + get('c') + '>'; };
for (let i = 0; i < 300; i++) {
  assert.throws(() => fails(Symbol('s')), { name: 'TypeError', message: 'Cannot convert a Symbol value to a string' });
  assert.strictEqual(log.join(), 'get a,a');
  assert.throws(() => fails({ valueOf() { throw new RangeError('mine'); } }), { name: 'RangeError', message: 'mine' });
  assert.throws(() => fails(Object.create(null)), { name: 'TypeError', message: 'Cannot convert object to primitive value' });
  assert.throws(() => 1n + i + 'a' + 'b' + x + 'c', TypeError);
  assert.strictEqual(fails(1n), '<a> and <1> and <c>');
}

// a variable that grows, and one that is read while it does
const grows = (n) => { let s = 'begin'; for (let i = 0; i < n; i++) { const before = s; s = s + ' <' + i + '> ' + (s.length + i); if (i % 97 === 0) assert(s.startsWith(before)); } return s; };
const assigned = (n) => { let s = ''; for (let i = 0; i < n; i++) s += '<' + i + '>' + (i & 1 ? 'odd' : 'even') + ',' + i; return s; };
const again = (n) => { let s = ''; for (let i = 0; i < n; i++) s = `${s}<${i}>` + 'x' + i + ';' + s.length; return s; };
const check = (n) => {
  let s = 'begin', t = '', u = '';
  for (let i = 0; i < n; i++) { const e = [s, ' <', i, '> ', s.length + i].join(''); s = e; t = [t, '<', i, '>', i % 2 ? 'odd' : 'even', ',', i].join(''); u = [u, '<', i, '>x', i, ';', u.length].join(''); }
  assert.strictEqual(grows(n), s);
  assert.strictEqual(assigned(n), t);
  assert.strictEqual(again(n), u);
};
for (let n = 0; n < 60; n++) check(n);
check(1500);
let shared = '';
const add = (x) => { shared += '[' + x + ':' + shared.length + ']'; };
for (let i = 0; i < 3000; i++) { const before = shared; add(i); assert.strictEqual(shared.length, before.length + `[${i}:${before.length}]`.length); }

// more of them than are put together at once
const many = new Function('a', 'b', `return ${"a + 'x' + b + ".repeat(40)}''`);
for (let i = 0; i < 300; i++) assert.strictEqual(many(i, 'y'), `${i}xy`.repeat(40));
function* gives(a) { return 'p' + (yield a) + ', ' + (yield a + 1) + ' and ' + a; }
for (let i = 0; i < 300; i++) { const g = gives(i); g.next(); g.next(1.5); assert.strictEqual(g.next(long).value, `p1.5, ${long} and ${i}`); }
