// Long texts that grow by sums of several parts, as template engines write them: the text belongs to a function outside. What was there before, and who else has it, stays as it is.
const assert = require('assert');
const make = Function(`return function t(l, n, keep) { var h = ""; (function () { for (var i = 0; i < n; i++) { if (keep !== undefined && i % keep.every === 0) keep.at.push(h);
  h = h + "<li>" + l[i % l.length] + "</li>"; } }).call(this); return h; }`)();
const slow = (l, n) => { const a = []; for (let i = 0; i < n; i++) a.push('<li>', String(l[i % l.length]), '</li>'); return a.join(''); };
const big = 'x'.repeat(3000), links = ['a'.repeat(300) + String(Math.PI), big.slice(5, 1500), 'é€'.repeat(90)];
const lists = { short: Array.from({ length: 97 }, (_, i) => `Note ${i}`), mixed: ['', 'a', 1, 2.5, null, true, 'many words '.repeat(9), ''], long: [big, 'b', ...links, 'c'.repeat(1024), 'd'.repeat(1025)], none: ['', ''] };
for (const [name, l] of Object.entries(lists)) {
  for (const n of [1, 2, 5, 9, 20, 40, 300]) {
    const want = slow(l, n);
    for (let k = 0; k < 300 / n + 4; k++) assert.strictEqual(make(l, n), want, `${name} ${n}`);
  }
  // each text on the way, read only when all are there
  const at = []; make(l, 200, { every: 3, at });
  at.forEach((h, i) => assert.strictEqual(h, slow(l, i * 3), `${name} ${i * 3}`));
}
// several go on from the same text, and one from itself
const from = Function('var h = ""; return { set(x) { h = x; }, add(a, b) { h = h + "[" + a + "|" + b + "]"; return h; }, self() { h = h + "(" + h + ")" + h.length; return h; } }')();
const begins = make(lists.short, 30), other = make(lists.short, 30);
for (let i = 0; i < 2000; i++) {
  from.set(begins);
  const one = from.add(i, 'one'), two = from.add('two', i);
  from.set(begins);
  const three = from.add('three', i);
  if (i % 50 === 0) {
    assert.strictEqual(one, `${other}[${i}|one]`);
    assert.strictEqual(two, `${other}[${i}|one][two|${i}]`);
    assert.strictEqual(three, `${other}[three|${i}]`);
    assert.strictEqual(begins, other);
  }
}
for (let i = 0; i < 300; i++) {
  from.set(begins); from.self();
  const s = from.self(), first = `${other}(${other})${other.length}`;
  assert.strictEqual(s, `${first}(${first})${first.length}`);
}
// a part that is a link to the text it is added to, or a cut of it
const parts = Function('var h = ""; return (x, p) => { h = x; h = h + "<" + p(h) + ">" + 1; h = h + "<" + p(h) + ">" + 2; return h; }')();
const plain = (x, p) => { for (const e of ['1', '2']) x = [x, '<', p(x), '>', e].join(''); return x; };
for (const p of [(h) => h.slice(2, 700), (h) => h + 'z', (h) => h + h, (h) => h.slice(-3), (h) => `${h}${h.length}!`]) for (let i = 0; i < 400; i++) { const x = make(lists.short, i % 60); if (i % 7 === 0 || i > 390) assert.strictEqual(parts(x, p), plain(x, p)); else parts(x, p); }
// the variable is another thing by then
const late = Function('var h = ""; return (o) => { h = o; h = h + "a" + 1 + "b" + 2; h = h + "c" + 3 + "d" + 4; return h; }')();
for (let i = 0; i < 3000; i++) { assert.strictEqual(late(i), `${i}a1b2c3d4`); if (i % 9 === 0) assert.strictEqual(late({ toString: () => 'no', valueOf: () => 7 }), '7a1b2c3d4'); }
