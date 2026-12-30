'use strict';
// Reflect.get and Reflect.has, traps of proxies, long lists as arguments of built-in functions, and toString of whole numbers, all many times:
// with what is quick, and in between with what is not.
const assert = require('assert');
const N = 20000, sym = Symbol('s');
class Up { get up() { return this.x + 1; } deep() { return 1; } }
const plain = { a: 1, b: undefined, [sym]: 2, 7: 'seven' }, made = Object.assign(new Up(), { x: 5 }), list = [1, , 3], bare = Object.create(null), froze = Object.freeze({ f: 1 });
const things = [plain, made, list, bare, froze, new Proxy(plain, {}), new Proxy(plain, { get: (t, k, r) => `got ${String(k)}`, has: (t, k) => k === 'q' }), () => 1, new Uint8Array([4, 5]), new String('text')];
const keys = ['a', 'b', 'x', 'up', 'deep', sym, 7, 0, 1, '1', 'length', 'q', 'name', 'f', -1, 1.5];
const get = (o, k) => Reflect.get(o, k), has = (o, k) => Reflect.has(o, k);
const want = things.map((o) => keys.map((k) => [o[k], k in o]));
for (let i = 0; i < N * 4; i++) {
  const x = i % things.length, y = (i * 7 + (i >> 5)) % keys.length;
  if (!Object.is(get(things[x], keys[y]), want[x][y][0]) || has(things[x], keys[y]) !== want[x][y][1]) assert.fail(`${x} ${String(keys[y])}`);
}
for (let i = 0; i < N; i++) { const o = { a: i }; assert(get(o, 'a') === i && has(o, 'a') && !has(o, 'c' + (i & 63))); if (i % 1000 === 0) assert.throws(() => get(i, 'a'), TypeError); }
let calls = 0;
const late = { get g() { calls++; return this; } };
for (let i = 0; i < 1000; i++) assert(get(late, 'g') === late && Reflect.get(late, 'g', plain) === plain);
assert.strictEqual(calls, 2000);
let gone = 0;
for (let i = 0; i < 3000; i++) { if (i === 2500) Object.prototype.lately = 1; gone += has(bare, 'lately') + has(plain, 'lately') + (get(plain, 'lately') ?? 0); }
delete Object.prototype.lately;
assert.strictEqual(gone, 1000);

// a trap may not deny what cannot change, whatever the target becomes
const target = { free: 1, late: 1 };
Object.defineProperty(target, 'fixed', { value: 1 });
Object.defineProperty(target, 'setter', { set() {} });
let answer = 2;
const watched = new Proxy(target, { get(t, k, r) { assert(r === watched && this !== undefined); return answer; }, set(t, k, v) { return v !== 0; }, has: () => false });
const read = (k) => watched[k], write = (k, v) => { watched[k] = v; };
let failed = 0;
for (let i = 0; i < N; i++) {
  if (i === N / 2) Object.defineProperty(target, 'late', { writable: false, configurable: false });
  const k = ['free', 'late', 'none', 'fixed', 'setter'][i % 5];
  try { if (read(k) !== answer) assert.fail(); } catch (e) { assert(e instanceof TypeError); failed++; }
  try { write(k, i % 3); if (i % 3 === 0) assert.fail(); } catch (e) { assert(e instanceof TypeError); failed++; }
}
answer = 1;
assert.strictEqual(read('fixed'), 1);
assert.strictEqual(read('late'), 1);
assert.throws(() => read('setter'), TypeError);
assert.throws(() => 'fixed' in watched, TypeError);
const spare = new Proxy({}, { get(t, k) { if (k === 'define') { Object.defineProperty(t, k, { value: 5 }); return 6; } return k; } });
assert.strictEqual(spare.other, 'other');
assert.throws(() => spare.define, TypeError);
{ const { proxy, revoke } = Proxy.revocable({}, { get() { revoke(); return 3; } }); assert.strictEqual(proxy.x, 3); assert.throws(() => proxy.x, TypeError); }

// lists of all lengths as arguments
const lists = [0, 1, 2, 3, 5, 9, 33, 200, 5000].map((n) => Array.from({ length: n }, (_, i) => (i * 37) % 101 - 50));
for (let r = 0; r < 300; r++) for (const l of lists) {
  if (r > 20 && l.length > 1000) continue;
  const a = [-1, -2, -3], b = [-1, -2, -3];
  if (a.push(...l) !== l.length + 3 || a[3] !== l[0] || a.at(-1) !== [-3, ...l].at(-1) || a.length !== l.length + 3) assert.fail(`push ${l.length}`);
  if (b.unshift(...l) !== l.length + 3 || b[l.length] !== -1 || b[0] !== [...l, -1][0] || b.at(-1) !== -3) assert.fail(`unshift ${l.length}`);
  if (Math.max(...l) !== l.reduce((x, y) => (x > y ? x : y), -Infinity) || Math.min(...l) !== l.reduce((x, y) => (x < y ? x : y), Infinity)) assert.fail(`max ${l.length}`);
}
const many = Array(40).fill(1);
const most = (...v) => Math.max(...many.slice(0, 20).fill(v[0]), ...v), least = (...v) => Math.min(...many.slice(0, 20).fill(v[0]), ...v);
for (let i = 0; i < 100; i++) {
  assert(Object.is(most(-0, 0), 0) && Object.is(least(0, -0), -0) && Object.is(most(-0, -0), -0) && Object.is(least(0, 0), 0) && Object.is(most(0, -0), 0) && Object.is(least(-0, 0), -0));
  assert(Number.isNaN(most(1, NaN, 2)) && Number.isNaN(least(NaN, 1)) && most('7', 3) === 7 && most(null, -1) === 0 && Number.isNaN(most(undefined)) && least(1.5, 2) === 1.5);
  const holes = Array(30); holes[3] = 1;
  const a = [0]; a.push(...holes); assert(a.length === 31 && 2 in a && a[4] === 1);
  const same = [1, 2, 3]; same.push(...same); assert.deepStrictEqual(same, [1, 2, 3, 1, 2, 3]); same.unshift(...same); assert.strictEqual(same.length, 12);
  const o = { length: 2 }; Array.prototype.push.call(o, ...many); assert(o.length === 42 && o[41] === 1);
  assert.throws(() => Object.freeze([1]).push(...many), TypeError);
  assert.throws(() => Math.max(...many, 1n), TypeError);
}
class Listed extends Array { } const listed = new Listed(); for (let i = 0; i < 50; i++) { listed.push(...many); listed.unshift(...many); } assert(listed.length === 4000 && listed instanceof Listed);

const text = (n) => n.toString();
for (let i = -N; i < N; i++) { const v = i % 9 === 0 ? i * 200003 : i; if (text(v) !== `${v}` || +text(v) !== v) assert.fail(`${v}`); if (i % 500 === 0) assert(text(i / 8) === String(i / 8) && text('t') === 't' && text(-0) === '0' && text(true) === 'true' && text(plain) === '[object Object]'); }
const old = Number.prototype.toString; Number.prototype.toString = function () { return 'mine'; }; assert.strictEqual(text(5), 'mine'); Number.prototype.toString = old; assert.strictEqual(text(5), '5');
console.log('ok');
