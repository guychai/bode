// Texts that grow in small steps, and keys that are made over and over, are what they would be if each was made alone: also when several go on from the same
// beginning, when a collection came between, and when the names went that such keys stood for.
'use strict';
const assert = require('node:assert');
const { setFlagsFromString } = require('node:v8');
setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const pieces = ['a', 'bc', 'déf', 'ghij,', 'x'.repeat(40), '\u{1f600}', 'y'.repeat(127), 'z'.repeat(128), '0123456789'];
// (each unit is put there one by one, without any join)
const plain = (list) => { const units = []; for (const t of list) for (let i = 0; i < t.length; i++) units.push(t.charCodeAt(i)); return String.fromCharCode(...units); };
const same = (t, list) => { const want = plain(list); assert.strictEqual(t.length, want.length); assert.ok(t === want, `${t.length} units`); assert.strictEqual(t.charCodeAt(t.length >> 1), want.charCodeAt(want.length >> 1)); };

// one that grows, step by step, with all that it was before
const grown = (seed, most) => {
  let t = '', n = 0; const list = [], before = [];
  while (t.length < most) { const p = pieces[(seed * 7 + n * n + n++) % 5]; t += p; list.push(p); before.push(t); }
  let sum = 0; for (const b of before) sum += b.length;
  return [t, list, before, sum];
};
for (let i = 0; i < 400; i++) {
  const [t, list, before] = grown(i, 60 + i * 3);
  if (i % 16 === 0) { same(t, list); for (let k = 0; k < before.length; k++) same(before[k], list.slice(0, k + 1)); }
}

// several that go on from the same one
const fork = (base, k) => { const a = base + pieces[k % 9], b = base + pieces[(k + 1) % 9], c = a + b[k % b.length], d = a + 'left', e = b + 'right' + k; return [a, b, c, d, e]; };
for (let i = 0; i < 600; i++) {
  const [t, list] = grown(i % 11, 100 + i % 430), k = i % 9, [a, b, c, d, e] = fork(t, i);
  if (i % 7 && i > 20) continue;
  const p = [...list, pieces[k]], q = [...list, pieces[(k + 1) % 9]];
  same(a, p); same(b, q); same(d, [...p, 'left']); same(e, [...q, 'right' + i]); same(t, list);
  assert.strictEqual(c.length, a.length + 1);
  if (i % 40 === 0) { gc(); same(a, p); same(b, q); same(t + 'more', [...list, 'more']); same(a + 'more', [...p, 'more']); }
}

// both halves are the same one, which has room behind it
const twice = (i) => { let t = 'start' + i; for (let k = 0; k < 20; k++) t += pieces[3]; return [t, t + t, t + t + t]; };
for (let i = 0; i < 300; i++) { const [t, two, three] = twice(i); if (i % 30 === 0) { same(two, [t, t]); same(three, [t, t, t]); } }

// made keys, with names that come and go
const bag = { k1: 'one', k2: 'two', 'k,3': 'three', '12': 'twelve', 'k-5': 'less' };
const read = (o, a, b) => o[a + b], text = (o, a, b) => o[`${a},${b}`], put = (o, a, b, v) => { o[a + b] = v; }, has = (o, k) => k in o;
for (let round = 0; round < 6; round++) {
  for (let i = 0; i < 300; i++) {
    assert.strictEqual(read(bag, 'k', i % 5), i % 5 === 1 ? 'one' : i % 5 === 2 ? 'two' : undefined);
    assert.strictEqual(text(bag, 'k', i % 5), i % 5 === 3 ? 'three' : undefined);
    assert.strictEqual(read(bag, '1', i % 5), i % 5 === 2 ? 'twelve' : undefined);
    assert.strictEqual(read(bag, 'k', -(i % 7)), i % 7 === 5 ? 'less' : undefined);
    const o = {}; put(o, 'new', i, i); assert.strictEqual(o['new' + i], i); assert.deepStrictEqual(Object.keys(o), ['new' + i]);
  }
  gc();
}
// kept strings that were keys: their names go with the objects, and others take the numbers
const kept = Array.from({ length: 500 }, (_, i) => 'gone/' + i);
const fill = (o, from) => { for (let i = 0; i < kept.length; i++) o[kept[i]] = from + i; return o; }, look = (o, i) => o[kept[i]];
for (let round = 0; round < 8; round++) {
  const o = fill({}, round * 1000);
  for (let i = 0; i < kept.length; i++) assert.strictEqual(look(o, i), round * 1000 + i);
  gc(); gc();
  // (many new names: a collection then looks for those that nobody needs)
  let last; for (let i = 0; i < 6000; i++) { last = {}; last['other' + round + '/' + i] = i; }
  assert.strictEqual(last['other' + round + '/5999'], 5999);
  gc(); gc();
  const empty = { k: 1 };
  for (let i = 0; i < kept.length; i++) { assert.strictEqual(look(empty, i), undefined); assert.ok(!has(empty, kept[i])); }
}
// integers of all sizes, as texts and in texts
const digits = (x) => '#' + x, alone = (x) => `${x}`;
for (let round = 0; round < 3; round++) {
  for (const x of [0, 9, 10, 99, 100, -1, -10, 512, 1024, 2147483647, -2147483648, 4294967296, 2 ** 40 + 1, 1e14, -1e14, 9007199254740991, 1e21, 0.5]) for (let i = 0; i < 30; i++) {
    assert.strictEqual(digits(x), '#' + JSON.stringify(x)); assert.strictEqual(alone(x), JSON.stringify(x)); assert.strictEqual(alone(x + i), JSON.stringify(x + i));
  }
  gc();
}
console.log('ok');
