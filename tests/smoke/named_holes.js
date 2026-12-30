// Elements that are not there, of arrays that also have names of their own: undefined as ever, unless a prototype has one or they are kept as properties.
// And arrays that are filled by assignments.
'use strict';
const assert = require('node:assert');
require('node:v8').setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const list = (n, full) => { const a = full ? Array.from({ length: n }, (_, i) => i * 3) : new Array(n); a.names = ['x']; a.types = [1]; a.provisional = n; return a; };
const read = (a, i) => a[i], has = (a, i) => Object.hasOwn(a, i), into = (a, i, v) => { a[i] = v; return a.length; };
const all = (f, a, n) => { const out = []; for (let i = 0; i < n; i++) out.push(f(a, i)); return out; };
const none = Array(8).fill(undefined);
const warm = () => { for (let r = 0; r < 300; r++) for (const a of [list(6, false), list(6, true), [1, , 3], new Array(5)]) { for (let i = 0; i < 8; i++) { read(a, i); has(a, i); } } };
const warmInto = () => { for (let r = 0; r < 300; r++) for (const a of [list(6, false), list(6, true), [1, , 3], new Array(5), []]) for (let i = 0; i < 9; i++) into(a, (i * 5) % 7, i); };
warm(); warmInto();

for (const round of [1, 2]) {
  assert.deepStrictEqual(all(read, list(6, false), 8), none);
  assert.deepStrictEqual(all(read, list(6, true), 8), [0, 3, 6, 9, 12, 15, undefined, undefined]);
  // elements that are properties: of frozen, sealed and far apart ones, and those with getters
  const frozen = Object.freeze(list(6, true)), sealed = Object.seal(list(6, true)), some = Object.freeze(Object.assign(list(6, false), { 2: 'two' }));
  assert.deepStrictEqual(all(read, frozen, 8), [0, 3, 6, 9, 12, 15, undefined, undefined]);
  assert.deepStrictEqual(all(read, sealed, 7), [0, 3, 6, 9, 12, 15, undefined]);
  assert.deepStrictEqual(all(read, some, 4), [undefined, undefined, 'two', undefined]);
  assert.deepStrictEqual(all(has, some, 4), [false, false, true, false]);
  assert.deepStrictEqual(all(has, frozen, 7), [true, true, true, true, true, true, false]);
  for (const a of [frozen, some]) for (const i of [0, 2, 5, 6, 9]) assert.throws(() => into(a, i, 1), TypeError);
  const got = list(6, false); let calls = 0;
  Object.defineProperty(got, 3, { get() { calls++; return 'got'; }, set(v) { calls += v; }, configurable: true });
  assert.deepStrictEqual(all(read, got, 5), [undefined, undefined, undefined, 'got', undefined]);
  into(got, 3, 10); into(got, 1, 'one'); assert.strictEqual(calls, 11); assert.strictEqual(got[1], 'one');
  delete got[3]; assert.strictEqual(read(got, 3), undefined); into(got, 3, 'own'); assert.strictEqual(got[3], 'own'); assert.strictEqual(calls, 11);
  const far = list(3, true); far[5000000] = 'far';
  assert.strictEqual(read(far, 5000000), 'far'); assert.strictEqual(read(far, 4999999), undefined); assert.strictEqual(has(far, 5000000), true); assert.strictEqual(far.length, 5000001);
  // writing into holes and at the end
  const grown = list(4, false);
  for (let i = 0; i < 40; i++) assert.strictEqual(into(grown, i, i), Math.max(4, i + 1));
  assert.deepStrictEqual([...grown], Array.from({ length: 40 }, (_, i) => i)); assert.deepStrictEqual(Object.keys(grown).slice(-4), ['39', 'names', 'types', 'provisional']);
  // lists that grow by assignments, from every size, with a collection in between
  for (const make of [() => [], () => list(0, false), (n) => new Array(n), (n) => list(n, false), () => [1, 2], () => Object.assign([1, 2, 3], { names: 1 })]) for (const n of [1, 3, 4, 9, 33, 130, 5000]) {
    const a = make(n); for (let i = 0; i < n; i++) { into(a, i, i * 0.5); if (i === 70) gc(); }
    assert.strictEqual(a.length, Math.max(n, make(n).length)); for (let i = 0; i < n; i++) if (a[i] !== i * 0.5) assert.fail(`${n}: ${i} is ${a[i]}`);
  }
  for (const stop of [Object.preventExtensions, (a) => Object.defineProperty(a, 'length', { writable: false })]) {
    const a = stop(list(3, true)); assert.throws(() => into(a, 3, 1), TypeError); assert.strictEqual(into(a, 1, 7), 3); assert.deepStrictEqual(all(read, a, 4), [0, 7, 6, undefined]);
  }
  // one that may not get longer, whose elements are in use when that is found out
  const within = (a, i, v) => { let sum = a[0] + a[1]; try { a[i] = v; } catch (e) { sum += e.name; } a[0] = sum; return a[0] === sum && a[1] === 3; };
  for (let r = 0; r < 200; r++) for (const n of [2, 3, 4, 7, 8, 9, 16, 17, 32]) for (const names of [false, true]) {
    const a = []; if (names) a.names = 1; for (let i = 0; i < n; i++) a[i] = i * 3;
    if (r % 3 === 0) Object.defineProperty(a, 'length', { writable: false }); else if (r % 7 === 0) Object.preventExtensions(a);
    const may = r % 3 !== 0 && r % 7 !== 0; assert.ok(within(a, n, 'new')); assert.strictEqual(a.length, may ? n + 1 : n); assert.strictEqual(a[n], may ? 'new' : undefined); assert.strictEqual(a[0], may ? 3 : '3TypeError');
  }
  const held = Object.preventExtensions(list(3, false)); assert.throws(() => into(held, 1, 1), TypeError); assert.strictEqual(read(held, 1), undefined);
  // names that are symbols, deleted, or many; a class of its own
  const mark = list(3, false); mark[Symbol('s')] = 1; delete mark.types; assert.deepStrictEqual(all(read, mark, 3), [undefined, undefined, undefined]); into(mark, 1, 'm'); assert.strictEqual(mark[1], 'm');
  const many = list(3, false); for (let i = 0; i < 60; i++) many['n' + i] = i; assert.strictEqual(read(many, 2), undefined); into(many, 2, 'z'); assert.strictEqual(many[2], 'z'); assert.strictEqual(many.n59, 59);
  class Own extends Array { constructor(n) { super(n); this.names = n; } get 4() { return 'class'; } }
  const own = new Own(6); assert.deepStrictEqual(all(read, own, 6), [undefined, undefined, undefined, undefined, 'class', undefined]); assert.throws(() => into(own, 4, 1), TypeError);
  assert.strictEqual(into(own, 3, 1), 6); assert.strictEqual(own[3], 1);
  // prototypes that get elements, and lose them
  Array.prototype[1] = 'above'; Object.prototype[7] = 'top';
  try {
    assert.deepStrictEqual(all(read, list(6, false), 9), [undefined, 'above', undefined, undefined, undefined, undefined, undefined, 'top', undefined]);
    assert.deepStrictEqual(all(has, list(6, false), 9), Array(9).fill(false));
    const a = list(6, false); into(a, 1, 'mine'); assert.strictEqual(read(a, 1), 'mine');
  } finally { delete Array.prototype[1]; delete Object.prototype[7]; }
  Object.defineProperty(Array.prototype, 2, { set(v) { this.caught = v; }, get() { return 'proto'; }, configurable: true });
  try { const a = list(6, false); into(a, 2, 'x'); assert.strictEqual(a.caught, 'x'); assert.strictEqual(has(a, 2), false); assert.strictEqual(read(a, 2), 'proto'); } finally { delete Array.prototype[2]; }
  assert.deepStrictEqual(all(read, list(6, false), 8), none);
  warm(); warmInto();
}
console.log('ok');
