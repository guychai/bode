// Built-in functions that call back: the callback drops its arguments and what they came from, and collects. What the function still needs has to live on.
// The expected results, in let_go_of_arguments.txt, are those of Node: `node tests/smoke/let_go_of_arguments.js --write` writes them.
'use strict';
const fs = require('fs'), file = __filename.replace(/js$/, 'txt'), lines = [];
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
const junk = () => { const a = []; for (let i = 0; i < 300; i++) a.push({ z: i, y: [i] }); gc(); return a.length; };
const mk = (n) => ({ tag: 'T' + n, deep: { n } });
const ok = (name, f) => { let r; try { r = f(); r = JSON.stringify(r); } catch (e) { r = 'throws ' + e.message; } junk(); lines.push(`${name} ${r}`); };
for (const m of ['find', 'findLast', 'filter', 'some', 'every', 'findIndex']) ok('array.' + m, () => { const a = [mk(1), mk(2)]; return a[m](function (x) { a.length = 0; x = null; arguments[0] = 1; junk(); return true; }); });
ok('reduce', () => { const a = [mk(1), mk(2), mk(3)]; return a.reduce((p, x) => { a.length = 0; const q = p; p = null; x = null; junk(); return q; }); });
ok('iter.find', () => { let n = 0; const it = { __proto__: Iterator.prototype, next() { return { done: n++ > 3, value: mk(n) }; }, return() { junk(); return {}; } }; return it.find((x) => { x = null; junk(); return true; }); });
ok('iter.filter', () => { let n = 0; const it = { __proto__: Iterator.prototype, next() { return { done: n++ > 3, value: mk(n) }; } }; return it.filter((x) => { x = null; junk(); return true; }).toArray(); });
ok('iter.reduce', () => { let n = 0; const it = { __proto__: Iterator.prototype, next() { junk(); return { done: n++ > 3, value: mk(n) }; } }; return it.reduce((p, x) => { const r = { p: p.tag, x }; p = x = null; junk(); return r; }); });
ok('iter.flatMap', () => { let n = 0; const it = { __proto__: Iterator.prototype, next() { junk(); return { done: n++ > 3, value: mk(n) }; } }; return it.flatMap((x) => { const l = [x, mk(9)]; x = null; junk(); return l; }).toArray(); });
ok('set.intersection', () => { const s = new Set([mk(1), mk(2)]); return [...s.intersection({ size: 5, has(x) { s.clear(); x = null; junk(); return true; }, keys() { return [].values(); } })]; });
ok('set.intersection2', () => { const s = new Set([mk(1), mk(2), mk(3)]); const all = [...s]; let i = 0; return [...s.intersection({ size: 1, has() { }, keys() { return { next() { const v = all.shift(); junk(); return v ? { done: false, value: v } : { done: true }; } }; } })]; });
ok('set.union', () => { const s = new Set([mk(1)]); let i = 0; return [...s.union({ size: 5, has() { }, keys() { s.clear(); return { next() { junk(); return { done: i++ > 2, value: mk(i) }; } }; } })]; });
ok('set.difference', () => { const s = new Set([mk(1), mk(2)]); return [...s.difference({ size: 5, has(x) { s.clear(); x = null; junk(); return false; }, keys() { } })]; });
ok('set.symdiff', () => { const s = new Set([mk(1), mk(2)]); let i = 0; return [...s.symmetricDifference({ size: 5, has() { }, keys() { return { next() { s.clear(); junk(); return { done: i++ > 2, value: mk(i) }; } }; } })]; });
ok('map.getOrInsertComputed', () => { const m = new Map(); const k = mk(1); return [m.getOrInsertComputed(mk(5), (x) => { x = null; junk(); return mk(6); }), [...m]]; });
ok('map.groupBy', () => { const a = [mk(1), mk(2)]; return [...Map.groupBy(a, (x) => { a.length = 1; x = null; junk(); return mk(7); })]; });
ok('object.groupBy', () => { const a = [mk(1), mk(2)]; return Object.groupBy(a, (x) => { x = null; junk(); return { toString() { junk(); return 'k'; } }; }); });
ok('array.map species', () => { const a = [mk(1), mk(2)]; a.constructor = { [Symbol.species]: function () { junk(); return []; } }; return a.map((x) => { x = null; a.length = 1; junk(); return mk(3); }); });
ok('array.from', () => Array.from({ length: 3, get 0() { junk(); return mk(1); }, get 1() { junk(); return mk(2); } }, (x) => { const y = x; x = null; junk(); return [y, mk(8)]; }));
ok('array.from iter', () => { let n = 0; return Array.from({ [Symbol.iterator]() { return { next() { junk(); return { done: n++ > 2, value: mk(n) }; } }; } }, (x) => { const y = { x }; x = null; junk(); return y; }); });
ok('concat', () => { const o = { length: 2, get 0() { junk(); return mk(1); }, get 1() { junk(); return mk(2); }, [Symbol.isConcatSpreadable]: true }; return [mk(0)].concat(o, mk(4)); });
ok('sort', () => { const a = [mk(3), mk(1), mk(2)]; return a.sort((x, y) => { a.length = 0; const r = x.deep.n - y.deep.n; x = y = null; junk(); return r; }); });
ok('toSorted', () => { const a = [mk(3), mk(1), mk(2)]; return a.toSorted((x, y) => { a.length = 0; const r = x.deep.n - y.deep.n; x = y = null; junk(); return r; }); });
ok('splice', () => { const a = [mk(1), mk(2), mk(3)]; return a.splice({ valueOf() { a.length = 1; junk(); return 0; } }, 3, mk(9)); });
ok('with', () => { const a = [mk(1), mk(2)]; return a.with({ valueOf() { a.length = 0; junk(); return 0; } }, mk(9)); });
ok('fill', () => { const a = [1, 2, 3]; return a.fill(mk(1), { valueOf() { junk(); return 1; } }); });
ok('assign', () => { const s = { get a() { delete s.b; junk(); return mk(1); }, b: mk(2), get c() { junk(); return mk(3); } }; return Object.assign({ set a(v) { junk(); this.q = v; } }, s); });
ok('entries', () => { const o = { get a() { delete o.b; junk(); return mk(1); }, b: mk(2), get c() { junk(); return mk(3); } }; return Object.entries(o); });
ok('fromEntries', () => { let n = 0; return Object.fromEntries({ [Symbol.iterator]() { return { next() { junk(); return { done: n++ > 2, value: { get 0() { junk(); return { toString() { junk(); return 'k' + n; } }; }, get 1() { junk(); return mk(n); } } }; } }; } }); });
ok('defineProperties', () => { const d = {}; for (const k of 'abc') Object.defineProperty(d, k, { enumerable: true, get() { junk(); return { get value() { junk(); return mk(k); }, get enumerable() { junk(); return true; } }; } }); return Object.defineProperties({}, d); });
ok('getOwnPropertyDescriptors', () => Object.getOwnPropertyDescriptors(new Proxy({ a: 1, b: 2 }, { getOwnPropertyDescriptor(t, k) { junk(); return { value: mk(k), configurable: true, writable: true, enumerable: true }; } })));
ok('replace', () => 'aXbX'.replaceAll('X', (x) => { x = null; junk(); return { toString() { junk(); return 'z'.repeat(20) + Math.PI; } }; }));
ok('replace rx', () => 'aXbXc'.replace(/(X)(b)?/g, (...x) => { x.length = 0; junk(); return { toString() { junk(); return 'q'.repeat(20) + Math.E; } }; }));
ok('rx custom', () => RegExp.prototype[Symbol.replace].call({ flags: 'g', global: true, lastIndex: 0, n: 0, exec() { junk(); return this.n++ < 3 ? { length: 2, get 0() { junk(); return { toString() { junk(); return 'a' + 'b'.repeat(15) + 1; } }; }, get 1() { junk(); return 'c'.repeat(17) + 2; }, get index() { junk(); return 0; }, groups: { get x() { junk(); return 'gg'.repeat(9) + 3; } } } : null; } }, 'hello', '<$1$<x>>'));
ok('match custom', () => RegExp.prototype[Symbol.match].call({ flags: 'g', lastIndex: 0, n: 0, exec() { junk(); return this.n++ < 3 ? { get 0() { junk(); return { toString() { junk(); return 'a' + 'b'.repeat(15) + 1; } }; } } : null; } }, 'hello'));
ok('split custom', () => { const r = { constructor: { [Symbol.species]: function () { junk(); return { set lastIndex(v) { this.i = v; }, get lastIndex() { return this.i + 1; }, exec() { junk(); return { length: 2, get 1() { junk(); return mk(1); } }; } }; } }, flags: '' }; return RegExp.prototype[Symbol.split].call(r, 'abcd'); });
ok('json', () => JSON.stringify({ a: { toJSON() { junk(); return { get b() { junk(); return mk(1); } }; } }, get c() { junk(); return [mk(2)]; } }, function (k, v) { junk(); return v; }));
ok('json.parse', () => JSON.parse('{"a":[1,{"b":2}],"c":{"d":[3]}}', function (k, v, c) { junk(); if (k === 'b') { this.b = null; return mk(k); } return typeof v === 'number' ? mk(v) : v; }));
ok('reflect.ownKeys', () => Reflect.ownKeys(new Proxy({}, { ownKeys() { junk(); return { length: 2, get 0() { junk(); return 'a'.repeat(20) + 1; }, get 1() { junk(); return 'b'.repeat(20) + 1; } }; } })));
ok('typed.from', () => Array.from(Uint8Array.from({ length: 2, get 0() { junk(); return { valueOf() { junk(); return 5; } }; }, 1: 3 }, (x) => { junk(); return x; })));
ok('bind', () => { const f = function () { return [this, ...arguments]; }.bind(mk(1), mk(2)); junk(); return f(mk(3)); });
ok('apply', () => (function () { junk(); return [...arguments]; }).apply(null, { length: 2, get 0() { junk(); return mk(1); }, get 1() { junk(); return mk(2); } }));
ok('error cause', () => { const e = new Error({ toString() { junk(); return 'm'.repeat(20) + 1; } }, { get cause() { junk(); return mk(1); } }); return [e.message, e.cause]; });
ok('aggregate', () => { let n = 0; const e = new AggregateError({ [Symbol.iterator]() { return { next() { junk(); return { done: n++ > 2, value: mk(n) }; } }; } }, 'x'); return e.errors; });
ok('tagged', () => String.raw({ raw: { length: 3, get 0() { junk(); return 'a'.repeat(20) + 1; }, get 1() { junk(); return 'b'.repeat(20) + 1; }, 2: 'e' } }, { toString() { junk(); return 'x'.repeat(20) + 2; } }));
ok('structuredClone', () => structuredClone({ get a() { junk(); return mk(1); }, get b() { delete this.c; junk(); return new Map([[mk(2), mk(3)]]); }, c: 1, get d() { junk(); return [mk(4)]; } }));

if (process.argv[2] === '--write') fs.writeFileSync(file, lines.join('\n') + '\n');
const want = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
for (let i = 0; i < Math.max(want.length, lines.length); i++) {
  if (lines[i] !== want[i]) { console.error(`${lines[i]}\n  expected: ${want[i]}`); process.exitCode = 1; }
}
