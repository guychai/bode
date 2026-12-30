// Objects that get many computed names, each in another order: they become dictionaries, to which machine code adds, and what an object
// does not have is looked for in its prototypes.
'use strict';
const assert = require('assert');

const add = (o, k, v) => { o[k] = v; };
const get = (o, k) => o[k];
const has = (o, k) => k in o;

let seed = 7;
const random = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
const names = [];
for (let i = 0; i < 90; i++) names.push('name' + i, i * 3);

// against a Map
function build(count, proto) {
  const o = proto === undefined ? {} : Object.create(proto);
  const m = new Map();
  for (let i = 0; i < count; i++) {
    const k = names[random(names.length)];
    const before = get(o, k);
    assert.strictEqual(before, m.get(k));
    add(o, k, (before || 0) + i + 0.5);
    m.set(k, (before || 0) + i + 0.5);
  }
  return [o, m];
}
function same(o, m) {
  assert.strictEqual(Object.keys(o).length, m.size);
  const texts = [...m.keys()].filter((k) => typeof k === 'string');
  const numbers = [...m.keys()].filter((k) => typeof k === 'number').sort((a, b) => a - b).map(String);
  assert.deepStrictEqual(Object.keys(o), [...numbers, ...texts]);
  for (const [k, v] of m) { assert.strictEqual(get(o, k), v); assert.ok(has(o, k)); assert.deepStrictEqual(Object.getOwnPropertyDescriptor(o, k), { value: v, writable: true, enumerable: true, configurable: true }); }
  let n = 0;
  for (const k in o) { assert.strictEqual(o[k], m.get(k) ?? m.get(+k)); n++; }
  assert.strictEqual(n, m.size);
}
const kept = [];
for (let i = 0; i < 400; i++) {
  const [o, m] = build(10 + random(120), i % 3 === 0 ? null : undefined);
  same(o, m);
  if (i % 10 === 0) kept.push([o, m]);
}
for (const [o, m] of kept) same(o, m);

const wide = () => { const o = build(100)[0]; delete o.name1; add(o, 'name1', 1); return o; };
const texts = names.filter((k) => typeof k === 'string');

// what is inherited
for (let i = 0; i < 100; i++) {
  const o = wide();
  assert.strictEqual(get(o, 'toString'), Object.prototype.toString);
  assert.strictEqual(get(o, '__proto__'), Object.prototype);
  assert.strictEqual(get(o, 'nowhere at all'), undefined);
  assert.strictEqual(get(o, 'nowhere' + i), undefined);
  assert.strictEqual(get(o, '01'), undefined);
  assert.strictEqual(get(o, ''), undefined);
  assert.strictEqual(get(o, Symbol.iterator), undefined);
  assert.strictEqual(has(o, 'valueOf'), true);
  assert.strictEqual(has(o, 'nowhere'), false);
  add(o, 'toString', i);
  assert.strictEqual(get(o, 'toString'), i);
  assert.ok(Object.hasOwn(o, 'toString'));
  add(o, '__proto__', null);
  assert.strictEqual(Object.getPrototypeOf(o), null);
  assert.strictEqual(get(o, 'valueOf'), undefined);
}

// numbers as texts, also without a prototype
for (const proto of [null, Object.prototype]) {
  for (let i = 0; i < 100; i++) {
    const o = Object.setPrototypeOf(wide(), proto);
    add(o, '1000', 'a');
    add(o, 1001, 'b');
    add(o, '01', 'c');
    add(o, '', 'd');
    assert.deepStrictEqual([get(o, 1000), get(o, '1000'), get(o, 1001), get(o, '1001'), get(o, '01'), get(o, 1), get(o, '')], ['a', 'a', 'b', 'b', 'c', o[1], 'd']);
    assert.deepStrictEqual(Object.keys(o).slice(-2), ['01', '']);
  }
}

// setters, and what cannot be assigned, above
let calls = 0;
const above = { set name200(v) { calls++; }, get name201() { return this.name1 + 1; } };
Object.defineProperty(above, 'name202', { value: 'fixed', writable: false });
for (const far of [0, 1, 2]) {
  let proto = above;
  for (let i = 0; i < far; i++) proto = Object.create(proto);
  calls = 0;
  for (let i = 0; i < 60; i++) {
    const o = Object.setPrototypeOf(wide(), proto);
    add(o, 'name200', 1);
    assert.ok(!Object.hasOwn(o, 'name200'));
    assert.strictEqual(get(o, 'name201'), 2);
    assert.throws(() => add(o, 'name201', 1), TypeError);
    assert.strictEqual(get(o, 'name202'), 'fixed');
    assert.throws(() => add(o, 'name202', 1), TypeError);
    add(o, 'name203', i);
    assert.strictEqual(get(o, 'name203'), i);
  }
  assert.strictEqual(calls, 60);
}
// a proxy, an array and a function above
const asked = [];
const watcher = new Proxy({}, { get(t, k) { asked.push(k); return 'got'; }, set(t, k, v, r) { asked.push(k); return Reflect.defineProperty(r, k, { value: v + 1, writable: true, enumerable: true, configurable: true }); } });
for (let i = 0; i < 60; i++) {
  const o = Object.setPrototypeOf(wide(), watcher);
  asked.length = 0;
  assert.strictEqual(get(o, 'name300'), 'got');
  add(o, 'name300', 1);
  assert.strictEqual(get(o, 'name300'), 2);
  assert.deepStrictEqual(asked, ['name300', 'name300']);
  const l = Object.setPrototypeOf(wide(), ['x', 'y']);
  assert.strictEqual(get(l, 'length'), 2);
  delete l[0];
  assert.strictEqual(get(l, 0), 'x');
  const f = Object.setPrototypeOf(wide(), function named() {});
  assert.strictEqual(get(f, 'name'), 'named');
}

// what must not grow, and what others look at
for (let i = 0; i < 60; i++) {
  const o = Object.preventExtensions(wide());
  assert.throws(() => add(o, 'name400', 1), TypeError);
  assert.strictEqual(get(o, 'name400'), undefined);
  const f = Object.freeze(wide());
  assert.throws(() => add(f, 'name1', 1), TypeError);
}
const parent = wide();
const child = Object.create(parent);
const look = (o) => o.name500;
for (let i = 0; i < 300; i++) assert.strictEqual(look(child), undefined);
add(parent, 'name500', 'new');
assert.strictEqual(look(child), 'new');
for (let i = 0; i < 300; i++) assert.strictEqual(look(child), 'new');
delete parent.name500;
assert.strictEqual(look(child), undefined);
Object.prototype.name501 = 'everywhere';
assert.strictEqual(get(wide(), 'name501'), 'everywhere');
delete Object.prototype.name501;
assert.strictEqual(get(wide(), 'name501'), undefined);

// in the middle of a loop over it
for (let i = 0; i < 60; i++) {
  const o = wide();
  const seen = [];
  for (const k in o) { seen.push(k); if (seen.length === 3) { add(o, 'late' + i, 1); delete o[Object.keys(o).at(-2)]; } }
  assert.strictEqual(new Set(seen).size, seen.length);
  assert.ok(seen.length >= 3 && !seen.includes('late' + i));
}
// deleted and added again: what is left out keeps the order
for (let i = 0; i < 60; i++) {
  const o = {};
  for (const k of texts) add(o, k, k);
  for (let j = i; j < 90; j += 4) { delete o['name' + j]; add(o, 'name' + j, j); }
  const order = [];
  const m = new Map(texts.map((k) => [k, k]));
  for (let j = i; j < 90; j += 4) { m.delete('name' + j); m.set('name' + j, j); }
  for (const k in o) order.push(k);
  assert.deepStrictEqual(order, [...m.keys()]);
  assert.deepStrictEqual({ ...o }, Object.fromEntries(m));
}
console.log('ok');
