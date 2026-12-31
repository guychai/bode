// Texts that are numbers as keys: of small and large objects, arrays, arguments, typed arrays and prototypes, as names of the source, made at work, and known before as names
'use strict';
const assert = require('node:assert');
const is = (a, b, why) => { if (!Object.is(a, b)) assert.fail(`${why}: ${String(a)}, not ${String(b)}`); };
const make = () => ({ get: new Function('o', 'k', 'return o[k]'), set: new Function('o', 'k', 'v', 'o[k] = v'), has: new Function('o', 'k', 'return k in o'), own: new Function('o', 'k', 'return Object.hasOwn(o, k)'), call: new Function('o', 'k', 'return o[k]()'), drop: new Function('o', 'k', 'return delete o[k]'), count: new Function('o', 'k', 'o[k] = (o[k] || 0) + 1') });
const names = ['0', '1', '7', '12', '100', '99999999', '100000000', '4294967294', '4294967295', '4294967296', '01', '-1', '1.5', '', ' 1', '1 ', '1e3', '00', 'a1', '1a', '٣', 'x', '12345678901'];
const made = (t) => [...t].join('') + ''; // the same text, not that of the source
const fresh = (t) => (t.length > 1 ? t.slice(0, 1) + t.slice(1) : t);
const objects = {
  small: () => ({ 1: 'one', 7: 'seven', x: 'ex' }), named: () => ({ x: 1, 100: 'hundred', '01': 'no index', '-1': 'nor this', '1.5': 'nor that' }), empty: () => ({}), bare: () => Object.assign(Object.create(null), { 1: 'one', 12: 'twelve' }),
  heir: () => Object.create({ 1: 'up', x: 'above' }, { 7: { value: 'own', writable: true, configurable: true, enumerable: true } }), large: () => { const o = {}; for (let i = 0; i < 300; i++) o[i * 3] = i; o.x = 'ex'; o['01'] = 'n'; return o; }, namesOnly: () => { const o = {}; for (let i = 0; i < 300; i++) o[`k${i}`] = i; return o; },
  list: () => ['zero', 'one', , 'three'], long: () => Array.from({ length: 200 }, (_, i) => `v${i}`), namedList: () => Object.assign(['zero', 'one'], { '01': 'n', x: 'ex' }), args: () => (function () { return arguments; })('p', 'q', 'r'), bytes: () => new Uint8Array([5, 6, 7]), far: () => ({ 4294967294: 'last', 4294967295: 'a name', 100000000: 'long' }),
};
const model = (o, k) => { const d = Object.entries(Object.getOwnPropertyDescriptors(o)).find(([n]) => n === k); return d === undefined ? undefined : d[1].value; };
for (const [kind, build] of Object.entries(objects)) for (const text of [(t) => t, fresh, made]) {
  const f = make(), o = build(), up = Object.getPrototypeOf(o);
  for (let round = 0; round < 60; round++) for (const n of names) {
    const k = text(n), there = Object.keys(o).includes(n), wanted = there ? model(o, n) : kind === 'heir' && Object.keys(up).includes(n) ? up[n] : undefined;
    if (round % 20 === 0) { is(f.get(o, k), wanted, `${kind}[${JSON.stringify(n)}]`); is(f.has(o, k), wanted !== undefined, `${n} in ${kind}`); is(f.own(o, k), there, `own ${n} of ${kind}`); } else { f.get(o, k); f.has(o, k); f.own(o, k); }
  }
  if (kind === 'bytes') continue;
  // assignments, with what they do to the order of keys
  for (let round = 0; round < 30; round++) {
    const a = build(), b = new Map(Object.entries(a));
    for (const n of names) { if (kind === 'long' && Number(n) > 1e6) continue; f.set(a, text(n), round); b.set(n, round); }
    const isIndex = (n) => String(n >>> 0) === n && n >>> 0 !== 4294967295, keys = [...b.keys()], wanted = [...keys.filter(isIndex).sort((p, q) => p - q), ...keys.filter((n) => !isIndex(n))];
    if (round % 10 === 0) { assert.deepStrictEqual(Object.keys(a), wanted, kind); for (const n of wanted) is(f.get(a, text(n)), b.get(n), `${kind}[${n}] assigned`); }
    for (const n of names) { is(f.drop(a, text(n)), true, 'delete'); is(f.has(a, text(n)), kind === 'heir' && (n === '1' || n === 'x'), `${n} deleted from ${kind}`); }
  }
}
// numbers and texts of them mean the same property
{
  const f = make(), o = {}, ids = Array.from({ length: 40 }, (_, i) => String(1000 + i * 7));
  for (let i = 0; i < 20000; i++) f.count(o, i & 1 ? ids[i % 40] : +ids[i % 40]);
  assert.deepStrictEqual(Object.values(o), Array(40).fill(500)); assert.deepStrictEqual(Object.keys(o), ids);
  const small = { 5: 1 }; for (let i = 0; i < 5000; i++) f.count(small, i & 1 ? '5' : 5); assert.deepStrictEqual(small, { 5: 5001 });
}
// getters, setters, frozen objects, functions and what comes later on a prototype
{
  const f = make(), said = [], o = { get 1() { return this === o ? 'got' : 'other'; }, set 2(v) { said.push(v); }, 3: 'x', 4() { return this === o; } };
  for (let i = 0; i < 2000; i++) { is(f.get(o, '1'), 'got', 'getter'); f.set(o, '2', i); is(f.get(o, '2'), undefined, 'no getter'); is(f.call(o, '4'), true, 'method'); is(f.get(o, '3'), 'x', 'value'); }
  is(said.length, 2000, 'setter');
  const frozen = Object.freeze({ 1: 1 }), list = Object.freeze(['a']); const strict = new Function('o', 'k', '"use strict"; o[k] = 2');
  for (let i = 0; i < 300; i++) { assert.throws(() => strict(frozen, '1'), TypeError); assert.throws(() => strict(list, '0'), TypeError); assert.throws(() => strict(frozen, '9'), TypeError); is(f.get(list, '0'), 'a', 'frozen'); }
  const g = make(), e = { 1: 1 }; for (let i = 0; i < 2000; i++) { is(g.get(e, '8'), undefined, 'absent'); is(g.get([1], '8'), undefined, 'absent'); }
  Object.prototype[8] = 'later'; try { is(g.get(e, '8'), 'later', 'on the prototype'); is(g.get([1], '8'), 'later', 'on that of arrays'); is(g.has(e, '8'), true, 'in'); is(g.own(e, '8'), false, 'own'); } finally { delete Object.prototype[8]; }
  is(g.get(e, '8'), undefined, 'gone again');
}
