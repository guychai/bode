// Arrays that are frozen, sealed, closed, or whose length stays: what can be read, changed and told of them, also from code that is warm, and when that happens in the middle of a loop
const assert = require('assert');
const out = [], say = (...l) => out.push(l.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' '));
const attempt = (f) => { try { return f(); } catch (e) { return e.name + ': ' + e.message; } };
const run = (f, n = 200) => { let r; for (let i = 0; i < n; i++) r = f(i); return r; };
const o1 = { id: 1 }, WAYS = {
  plain: (a) => a, frozen: Object.freeze, sealed: Object.seal, closed: Object.preventExtensions,
  short: (a) => Object.defineProperty(a, 'length', { writable: false }),
  closedShort: (a) => Object.defineProperty(Object.preventExtensions(a), 'length', { writable: false }),
  shortClosed: (a) => Object.preventExtensions(Object.defineProperty(a, 'length', { writable: false })),
  sealedFrozen: (a) => Object.freeze(Object.seal(a)), frozenSealed: (a) => Object.seal(Object.freeze(a)), twice: (a) => Object.freeze(Object.freeze(a)),
  oneFixed: (a) => a.length > 1 ? Object.freeze(Object.defineProperty(a, 1, { writable: false })) : Object.freeze(a),
};
const LISTS = [() => [], () => [5], () => [3, 1, 2], () => ['b', , 'a', undefined], () => [1.5, 'x', null, o1, true, 7n], () => Array.from({ length: 40 }, (_, i) => i * 3 % 17), () => Object.assign([1, 2, 3], { name: 'n' }), () => { const a = [1, 2]; a[5000] = 3; return a; }, () => /b(c)/.exec('abc'), () => new Array(6)];
const text = (v) => { let r; try { r = JSON.stringify(v, (k, x) => typeof x === 'bigint' ? x + 'n' : x === undefined ? 'undefined' : x); } catch (e) { r = e.name; } return r === undefined ? String(v) : r.length > 200 ? r.length + r.slice(0, 40) : r; };
const DEEDS = {
  set: (a) => { a[0] = 'new'; }, setStrict: (a) => { 'use strict'; a[0] = 'new'; }, setLast: (a) => { 'use strict'; a[a.length - 1] = 'new'; }, setHole: (a) => { 'use strict'; a[1] = 'new'; }, append: (a) => { 'use strict'; a[a.length] = 'new'; },
  far: (a) => { 'use strict'; a[a.length + 9] = 'new'; }, inc: (a) => { 'use strict'; a[0]++; }, del: (a) => delete a[0], delStrict: (a) => { 'use strict'; return delete a[0]; }, delFar: (a) => delete a[999],
  push: (a) => a.push(1), push0: (a) => a.push(), pushAll: (a) => a.push(...[1, 2]), pop: (a) => a.pop(), shift: (a) => a.shift(), unshift: (a) => a.unshift(0), unshift0: (a) => a.unshift(), splice: (a) => a.splice(1, 1), spliceIn: (a) => a.splice(1, 0, 9), splice0: (a) => a.splice(0, 0),
  sort: (a) => a.sort().length, sortBy: (a) => a.sort((x, y) => x < y ? 1 : -1).length, reverse: (a) => a.reverse().length, fill: (a) => a.fill(4).length, copyWithin: (a) => a.copyWithin(0, 1).length,
  length0: (a) => { a.length = 0; }, lengthSame: (a) => { 'use strict'; a.length = a.length; }, lengthMore: (a) => { 'use strict'; a.length += 2; }, reflectSet: (a) => Reflect.set(a, 0, 1), reflectDel: (a) => Reflect.deleteProperty(a, 0), assign: (a) => Object.assign(a, ['z']).length,
  define: (a) => Object.defineProperty(a, 0, { value: 'd' }).length, defineSame: (a) => Object.defineProperty(a, 0, { value: a[0] }).length, defineFlags: (a) => Object.defineProperty(a, 0, { enumerable: false }).length, defineGetter: (a) => Object.defineProperty(a, 0, { get() { return 1; } }).length,
  name: (a) => { 'use strict'; a.extra = 1; }, proto: (a) => Object.setPrototypeOf(a, null) === a, child: (a) => { 'use strict'; const c = Object.create(a); c[0] = 1; return c[0]; }, swap: (a) => { 'use strict'; [a[0], a[1]] = [a[1], a[0]]; }, forIn: (a) => { 'use strict'; for (a[0] of [1, 2]); },
};
const told = (a) => [Object.keys(a).length ? Object.isFrozen(a) : null, Object.isSealed(a), Object.isExtensible(a), Object.getOwnPropertyDescriptor(a, 0), Object.getOwnPropertyDescriptor(a, 'length'), Object.keys(a), Reflect.ownKeys(a).length];
for (const [way, f] of Object.entries(WAYS)) {
  LISTS.forEach((make, i) => {
    // (V8 calls those without elements frozen as soon as nothing can be added, and leaves their length writable then)
    if (Object.keys(make()).length === 0 && way !== 'plain' && way !== 'frozen') return;
    const a = f(make());
    say(way, i, text(told(a)), text(a), text(Object.getOwnPropertyDescriptors(a)));
    for (const [name, deed] of Object.entries(DEEDS)) {
      const b = f(make()), r = attempt(() => deed(b));
      say(' ', name, text(r), text(b), text(told(b)));
    }
  });
}
const { createHash } = require('crypto');
const sum = createHash('sha256').update(out.join('\n')).digest('hex').slice(0, 16);
if (process.argv[2]) console.log(out.join('\n'));

// all that only reads, warm, with a frozen list among plain ones
const READS = {
  index: (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; }, of: (a) => { let s = 0; for (const x of a) s += x; return s; }, in: (a) => { let s = ''; for (const i in a) s += i; return s; }, map: (a) => a.map((x) => x + 1), filter: (a) => a.filter((x) => x & 1),
  each: (a) => { let s = 0; a.forEach((x, i, all) => { s += x * i + all.length; }); return s; }, find: (a) => a.find((x) => x > 5), index1: (a) => a.findIndex((x) => x > 5), some: (a) => a.some((x) => x > 5), every: (a) => a.every((x) => x > 5), reduce: (a) => a.reduce((x, y) => x + y, 0), reduce1: (a) => a.length ? a.reduce((x, y) => x + y) : 0,
  right: (a) => a.reduceRight((x, y) => x + '-' + y, ''), flat: (a) => a.flatMap((x) => [x, x]), slice: (a) => a.slice(1), spread: (a) => [...a, 1], concat: (a) => a.concat(a), args: (a) => Math.max(...a, 0), apply: (a) => Math.max.apply(null, a), from: (a) => Array.from(a), rest: ([x, ...l]) => l, two: ([x = 0, y = 0]) => x + y,
  sorted: (a) => a.toSorted((x, y) => y - x), reversed: (a) => a.toReversed(), spliced: (a) => a.toSpliced(0, 1), with: (a) => a.length ? a.with(0, 9) : 0, join: (a) => a.join(), json: (a) => JSON.stringify(a), at: (a) => a.at(-1), has: (a) => a.includes(7), where: (a) => a.indexOf(7) + a.lastIndexOf(7), entries: (a) => [...a.entries()], keys: (a) => Object.keys(a), typed: (a) => [...new Float64Array(a)],
  isIn: (a) => (0 in a) + ' ' + (99 in a), own: (a) => a.hasOwnProperty(0), set: (a) => [...new Set(a)], clone: (a) => structuredClone(a), copy: (a) => ({ ...a }), isArray: (a) => Array.isArray(a),
};
const numbers = [[], [7], [1, 2, 3], [8, 1, 9, 7, 2], Array.from({ length: 150 }, (_, i) => i % 13)];
for (const [name, f] of Object.entries(READS)) for (const l of numbers) {
  const frozen = Object.freeze(l.slice()), expected = f(l.slice());
  run((i) => assert.deepStrictEqual(f(i % 3 ? frozen : l), expected, name), 60);
  run(() => assert.deepStrictEqual(f(frozen), expected, name), 60);
  assert.deepStrictEqual(frozen, l);
  const copy = f(frozen);
  if (Array.isArray(copy)) { assert(Object.isExtensible(copy)); copy.push(1); copy[0] = 5; assert.deepStrictEqual(frozen, l); }
}

// assignments that are warm meet a frozen list
const store = (a, i, v) => { a[i] = v; }, strict = (a, i, v) => { 'use strict'; a[i] = v; }, sum3 = (a) => a[0] + a[1] + a[2];
for (const f of [store, strict]) {
  const p = [1, 2, 3], z = Object.freeze([1, 2, 3]);
  run((i) => f(p, i % 3, i));
  for (let i = 0; i < 100; i++) { const r = attempt(() => f(z, i % 3, 'WRONG')); if (f === strict) assert.strictEqual(r, `TypeError: Cannot assign to read only property '${i % 3}' of object '[object Array]'`); f(p, i % 3, i); }
  assert.strictEqual(sum3(z), 6);
  assert.deepStrictEqual(p, [99, 97, 98]);
  assert.match(String(attempt(() => { 'use strict'; f(z, 3, 'WRONG'); return 'done'; })), f === strict ? /Cannot add property 3, object is not extensible/ : /done/);
  assert.strictEqual(z.length, 3);
}
// frozen while a loop writes to it, by what it calls
const midway = (a, at, freeze) => { for (let i = 0; i < a.length; i++) { a[i] = i * 2; if (i === at) freeze(a); } return a; };
const nothing = () => {}, freeze = (a) => { Object.freeze(a); }, byName = (a) => { Object.defineProperty(a, 'length', { writable: false }); Object.preventExtensions(a); };
run(() => midway([1, 1, 1, 1, 1], 9, nothing));
assert.deepStrictEqual(run((i) => midway([1, 1, 1, 1, 1], 2, i % 2 ? nothing : freeze)), [0, 2, 4, 6, 8]);
assert.deepStrictEqual(run(() => midway([1, 1, 1, 1, 1], 2, freeze)), [0, 2, 4, 1, 1]);
assert.deepStrictEqual(run(() => midway([1, 1, 1, 1, 1], 2, byName)), [0, 2, 4, 6, 8]);
const twice = (a) => { a[0] = 1; Object.freeze(a); a[0] = 2; a[1] = 2; return a[0] + a[1]; };
assert.strictEqual(run(() => twice([0, 5])), 6);
// a callback that freezes what is gone through
assert.deepStrictEqual(run(() => { const a = [1, 2, 3]; return a.map((x, i) => { if (i === 1) Object.freeze(a); a[2] = 9; return x; }); }), [1, 2, 9]);
// templates
const tag = (s, ...v) => { s[0] = 'WRONG'; let r = ''; for (let i = 0; i < s.length; i++) r += s[i] + s.raw[i] + (v[i] ?? ''); return r; };
assert.strictEqual(run((i) => tag`a\n${1}b${2}`), 'a\na\\n1bb2');
assert.deepStrictEqual((() => { const s = ((x) => x)`q${1}w`; return [Object.isFrozen(s), Object.isFrozen(s.raw), Object.getOwnPropertyDescriptor(s, 0), Reflect.ownKeys(s)]; })(), [true, true, { value: 'q', writable: false, enumerable: true, configurable: false }, ['0', '1', 'length', 'raw']]);
// a proxy of one has to say what is there
const lying = new Proxy(Object.freeze([1, 2]), { get: (t, k, r) => k === '0' ? 'lie' : Reflect.get(t, k, r) });
assert.throws(() => run(() => lying[0]), TypeError);
assert.strictEqual(run(() => lying[1]), 2);
const p = new Proxy(Object.freeze([1, 2]), { set: () => true, deleteProperty: () => true, defineProperty: () => true });
for (const f of [() => { p[0] = 3; }, () => delete p[0], () => Object.defineProperty(p, 0, { value: 3 })]) assert.throws(f, TypeError);
// one that is frozen is the prototype of others
const child = Object.create(Object.freeze(['x', 'y']));
assert.strictEqual(run(() => { child[0] = 'z'; return child[0]; }), 'x');
class List extends Array {}
const special = Object.freeze(List.from([1, 2, 3]));
assert(run(() => special.map((x) => x)) instanceof List);
assert.strictEqual(run(() => special.filter((x) => x > 1).length), 2);
console.log(sum);
