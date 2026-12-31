'use strict';
// Deep equality of plain data is found out at once, and nothing that is not so plain may be taken for it.
const assert = require('node:assert');
const { isDeepStrictEqual: strict } = require('node:util');
const lines = [];
const loose = (a, b) => { try { assert.deepEqual(a, b); return true; } catch (e) { return e.code === 'ERR_ASSERTION' ? false : e.message; } };
const partial = (a, b) => { try { assert.partialDeepStrictEqual(a, b); return true; } catch (e) { return e.code === 'ERR_ASSERTION' ? false : e.message; } };
const tryStrict = (a, b) => { try { return strict(a, b); } catch (e) { return e.message; } };
const t = (name, a, b) => lines.push([name, tryStrict(a, b), tryStrict(b, a), loose(a, b), partial(a, b)].join(' '));

const data = () => ({ id: 1, name: 'x'.repeat(3), tags: ['a', 'b'], deep: { on: true, none: null, un: undefined, list: [1, [2, { z: 3n }]] } });
t('same', data(), data());
t('last leaf', data(), Object.assign(data(), { deep: { on: true, none: null, un: undefined, list: [1, [2, { z: 4n }]] } }));
t('numbers and texts', { a: 1 }, { a: '1' });
t('NaN', [NaN, { a: NaN }], [NaN, { a: NaN }]);
t('zeros', [0], [-0]);
t('zeros in objects', { a: 0 }, { a: -0 });
t('null and undefined', { a: null }, { a: undefined });
t('order of keys', { a: 1, b: 2 }, { b: 2, a: 1 });
t('one more', { a: 1 }, { a: 1, b: undefined });
t('one more element', [1], [1, undefined]);
t('hole', [1, , 3], [1, undefined, 3]);
t('holes', [1, , 3], [1, , 3]);
t('hole at the end', new Array(2), [undefined, undefined]);
t('length only', Object.assign([1], { length: 5 }), [1, , , , ,]);
t('list with a name', Object.assign([1], { a: 1 }), [1]);
t('lists with names', Object.assign([1], { a: 1 }), Object.assign([1], { a: 2 }));
t('list and object', [1], { 0: 1 });
t('indexes', { 1: 'a', 2: 'b' }, { 1: 'a', 2: 'c' });
t('symbols', { [Symbol.for('q')]: 1 }, { [Symbol.for('q')]: 2 });
t('same symbols', { [Symbol.for('q')]: 1 }, { [Symbol.for('q')]: 1 });
const hidden = (v) => Object.defineProperty({ a: 1 }, 'h', { value: v });
t('hidden', hidden(1), hidden(2));
const seen = [];
const get = (n, v) => ({ get a() { seen.push(n); return v; }, b: v });
t('getters', get('x', 1), get('y', 1));
t('getters of others', get('x', 1), get('y', 2));
const bad = () => ({ a: 1, get b() { throw new Error('read'); } });
t('getter that throws', bad(), bad());
t('mismatch before it', { ...{ a: 1 }, get b() { throw new Error('read'); } }, { ...{ a: 2 }, get b() { throw new Error('read'); } });
class A { constructor(x) { this.x = x; } }
class B { constructor(x) { this.x = x; } }
t('class', new A(1), new A(1));
t('classes', new A(1), new B(1));
t('class and object', new A(1), { x: 1 });
class P { #p; constructor(x) { this.#p = x; this.y = 1; } get p() { return this.#p; } }
t('private', new P(1), new P(2));
class T { constructor(x) { this.x = x; } get [Symbol.toStringTag]() { return `T${this.x}`; } }
t('tags', new T(1), new T(2));
t('own tag', { [Symbol.toStringTag]: 'a' }, { [Symbol.toStringTag]: 'b' });
t('no prototype', Object.assign(Object.create(null), { a: 1 }), Object.assign(Object.create(null), { a: 1 }));
t('prototype or not', Object.assign(Object.create(null), { a: 1 }), { a: 1 });
t('constructor', { constructor: 1 }, { constructor: 1 });
t('constructors', { constructor: 1 }, { constructor: 2 });
t('functions', { f: () => 1 }, { f: () => 1 });
const f = () => 1;
t('one function', { f }, { f });
for (const [n, make] of Object.entries({
  Date: (x) => new Date(x), RegExp: (x) => new RegExp(`a${x}`), Map: (x) => new Map([[1, { x }]]), Set: (x) => new Set([{ x }]), Error: (x) => new Error(`e${x}`), Number: (x) => Object(x),
  String: (x) => Object(`${x}`), bytes: (x) => new Uint8Array([x]), buffer: (x) => new Uint8Array([x]).buffer, URL: (x) => new URL(`http://a/${x}`), Proxy: (x) => new Proxy({ x }, {}), args: (x) => (function () { return arguments; })(x),
  boxed: (x) => Object.assign(Object(true), { x }), dict: (x) => { const o = { a: 1, b: 2, x }; delete o.a; return o; }, many: (x) => { const o = {}; for (let i = 0; i < 300; i++) o[`k${i}`] = i; o.x = x; return o; },
  heir: (x) => Object.create(Error.prototype, { message: { value: `m${x}` } }), weak: () => new WeakMap(),
})) {
  t(n, [make(1)], [make(1)]);
  t(`${n}, another`, { v: make(1) }, { v: make(2) });
}
// one that lies in itself against one that has it: this depends on whether a comparison ran out of stack before
const inside = (when) => {
  const a = {}; a.a = a;
  const b = { a: { a } };
  t(`${when}: itself, and what has it`, a, b);
  const l = []; l.push(l);
  t(`${when}: a list likewise`, l, [[l]]);
  const c = { a: {} }, d = { a: c };
  t(`${when}: one in the other`, c, d);
  const e = { a: 1 };
  t(`${when}: the same twice, but not in itself`, { x: e, y: e, z: [e, e] }, { x: e, y: { a: 1 }, z: [{ a: 1 }, e] });
};
inside('before');
const ring = () => { const o = { a: 1 }; o.o = o; return o; };
t('ring', ring(), ring());
const two = () => { const a = [1], b = [a]; a.push(b); return a; };
t('two in a ring', two(), two());
inside('after');
let deep = [1], other = [1], off = [2];
for (let i = 0; i < 230; i++) { deep = [deep]; other = [other]; off = [off]; }
t('deep', deep, other);
t('deep, another', deep, off);
t('primitives', 1, 1); t('two texts', 'a', 'b'); t('nothing', undefined, null); t('symbol', Symbol.iterator, Symbol.iterator);
t('object and none', {}, null); t('list and text', [], ''); t('empty', {}, {}); t('empty lists', [], []); t('empty both', [], {});
const old = Array.prototype[Symbol.toStringTag];
Array.prototype[Symbol.toStringTag] = 'L';
t('tag for all lists', [1], [1]);
delete Array.prototype[Symbol.toStringTag];
assert.strictEqual(old, undefined);
lines.push(seen.join(''));
const text = lines.join('\n');
if (process.argv[2] === 'show') console.log(text);
assert.strictEqual(require('node:crypto').createHash('sha256').update(text).digest('hex').slice(0, 16), '3a1ebb55066cb038');
console.log('ok');
