// Small built-in functions, as machine code does them and by the short way to Blood code: with what they mostly get, with what is odd, and after a program has
// changed what they are or what they find. small_natives.txt has what Node 26 says; to make it anew: `node small_natives.js --print > small_natives.txt`.
'use strict';
const { inspect } = require('util');
const lines = [];
const show = (v) => inspect(v, { depth: 3, maxArrayLength: 12, breakLength: Infinity });
const attempt = (f, ...a) => { try { return show(f(...a)); } catch (e) { return `${e.name}: ${e.message}`; } };
const say = (name, ...a) => lines.push(`${name} ${attempt(...a)}`);
// the same code sees what is usual for long, then each of the others, each of them more than once, and what is usual again
function go(name, src, usual, ...odd) {
  const f = new Function('return ' + src)();
  const run = new Function('f', 'n', 'a', 'let r; for (let i = 0; i < n; i++) r = f(...a); return r;');
  run(f, 3000, usual);
  say(`${name} usual`, f, ...usual);
  odd.forEach((a, i) => { for (const n of [1, 30]) { try { run(f, n, a); } catch {} } say(`${name} ${i}`, f, ...a); });
  say(`${name} after`, f, ...usual);
  // of many kinds from the start
  const g = new Function('return ' + src)();
  for (let i = 0; i < 400; i++) for (const a of [usual, ...odd]) { try { g(...a); } catch {} }
  [usual, ...odd].forEach((a, i) => say(`${name} mixed ${i}`, g, ...a));
}
const text = 'hello world, this is it', long = 'ab/'.repeat(300) + 'end', part = (long + 'xyz').slice(3, 40), wide = 'a\u{1F600}b';
const hole = [1, , 3], far = [1, 2, 3]; far.length = 6;
const named = [1, 2, 3]; named.x = 1;
const nums = [0, -0, 1, -1, 7, -7, 2.5, -2.5, NaN, Infinity, -Infinity, 2 ** 31, 2 ** 32, 2 ** 40, -(2 ** 31), 2 ** 53, 1e300, '3', '', null, undefined, true, 'x', { valueOf() { return 2; } }, 5n, Symbol.iterator];

// ---- at
const ats = [[[1, 2, 3], 0], [[1, 2, 3], -1], [[1, 2, 3], 3], [[1, 2, 3], -4], [[], 0], [[], -1], [[1.5, 'a', {}, null], 1], [[1.5, 'a', {}, null], -1], [hole, 1], [hole, -2], [far, -1], [far, 2], [far, 4], [named, 1],
  [Object.freeze([1, 2]), 1], ['abc', 1], ['abc', -1], ['abc', 3], ['abc', -9], [wide, 1], [wide, -2], [part, 2], [new Uint8Array([4, 5]), -1], [{ at: (x) => ['own', x] }, 5], [null, 1], [undefined, 1], [5, 1]];
go('at', '(o, i) => o.at(i)', [[1, 2, 3, 4], 2], ...ats, ...nums.map((n) => [[1, 2, 3], n]));
go('at text', '(o, i) => o.at(i)', ['hello', 2], ...ats, ...nums.map((n) => ['abc', n]));
go('at last', '(o) => o.at(-1)', [[1, 2, 3, 4]], ...ats.map(([o]) => [o]));
go('at none', '(o) => o.at()', [[1, 2, 3, 4]], [[]], ['abc'], [hole]);
go('at sum', '(o) => { let s = 0; for (let i = -o.length; i < o.length; i++) s += o.at(i); return s; }', [[1, 2, 3, 4]], [[1.5, 2.5]], [['a', 1]], [hole]);

// ---- unshift
const un = (o, x) => { const n = o.unshift(x); return [n, o]; };
go('unshift', '(o, x) => { const a = [...o]; const n = a.unshift(x); return [n, a.length, a]; }', [[1, 2], 0], ...[[], [1], [1, 2, 3], [1, 2, 3, 4], Array.from({ length: 99 }, (_, i) => i), Array.from({ length: 101 }, (_, i) => i)].map((a) => [a, 'x']), [[1.5], { a: 1 }], [[1], undefined], [hole, 1]);
go('unshift own', '(o, x) => { const n = o.unshift(x); const r = [n, o.length, o]; o.shift(); return r; }', [[1, 2, 3], 0], [[1, , 3], 0], [[], 'q']);
for (const o of [Object.freeze([1, 2]), Object.seal([1, 2]), Object.preventExtensions([]), (() => { const a = [1]; Object.defineProperty(a, 'length', { writable: false }); return a; })()]) for (let i = 0; i < 2; i++) say('unshift stuck', un, o, 0);
go('unshift many', '(n) => { const a = []; for (let i = 0; i < n; i++) a.unshift(i); let s = 0; for (let i = 0; i < a.length; i++) s = (s * 31 + a[i]) | 0; return [a.length, s, a[0], a.at(-1)]; }', [10], [0], [1], [4], [5], [250]);
go('unshift new', '(x) => { const a = [x]; a.unshift(x + 1); a.unshift(x + 2); a.unshift(x + 3); a.push(9); return a; }', [1], ['s'], [1.5]);
go('unshift self', '() => { const a = [1, 2]; a.unshift(a); return [a.length, a[0] === a, a[1], a[2]]; }', []);

// ---- searches in text
const texts = [[text, 'it'], [text, 'hello'], [text, ''], ['', ''], ['', 'a'], [text, 'zz'], [long, '/'], [long, 'end'], [long, 'ab'], [part, 'ab'], [wide, '\u{1F600}'], ['aaa', 'aa'], ['ab', 'abc'], [text, undefined], [text, 5], ['a5', 5], ['a5', '5'], [['a', 'b'], 'b']];
for (const m of ['indexOf', 'lastIndexOf', 'includes', 'startsWith', 'endsWith']) {
  go(m, `(s, t) => s.${m}(t)`, [text, 'is'], ...texts);
  go(`${m} from`, `(s, t, n) => s.${m}(t, n)`, [text, 'is', 3], ...texts.flatMap(([s, t]) => [0, 1, 14, 22, 23, 400, -5].map((n) => [s, t, n])), ...nums.map((n) => [text, 'i', n]), ...nums.map((n) => ['abc', '', n]));
  go(`${m} zero`, `(s, t) => s.${m}(t, 0)`, [text, 'hello'], ...texts);
}
go('indexOf all', '(s, t) => { const r = []; for (let i = s.indexOf(t); i !== -1; i = s.indexOf(t, i + 1)) r.push(i); return r; }', [text, 'i'], [long.slice(0, 30), 'a'], [part, 'b/'], ['aaaa', 'aa']);

// ---- numbers
for (const m of ['max', 'min']) {
  go(`${m} 0`, `() => Math.${m}()`, []);
  go(`${m} 1`, `(a) => Math.${m}(a)`, [3], ...nums.map((n) => [n]));
  go(`${m} 2`, `(a, b) => Math.${m}(a, b)`, [3, 4], ...nums.flatMap((n) => [[n, 1], [1, n], [n, n], [0, n], [-0, n]]));
  go(`${m} 3`, `(a, b, c) => Math.${m}(a, b, c)`, [3, 9, 4], ...nums.flatMap((n) => [[n, 1, 2], [1, n, 2], [1, 2, n], [-0, n, 0], [NaN, n, 1]]));
  go(`${m} 5`, `(a, b, c) => Math.${m}(a, b, c, a, b)`, [3, 9, 4], [1.5, 2, -1], [NaN, 1, 2]);
}
for (const m of ['sign', 'clz32', 'abs', 'cbrt', 'log2', 'pow', 'hypot']) go(m, `(a) => Math.${m}(a, 2)`, [3], ...nums.map((n) => [n]));
go('sign kept', '(a) => Object.is(Math.sign(a), -0)', [3], [-0], [0], [-3]);
go('parseFloat', '(s) => parseFloat(s)', ['4.5'], ...['', ' ', '1', '-1', '+1', '.5', '5.', '.', '-.5e1', '1e3', '1e', '1e+', '1e-3x', '1.2.3', 'x1', '0x10', ' \n\t12px', '-0', 'Infinity', '-Infinityx', 'Infinit', '+Infinity', '1_000', '9007199254740993', '0.1', '123456789012345678', '1e400',
  '1e-400', '0.000001', '4.35', '1.005', '100000000000000.1', '99999999999999.99', '5e-324', '1'.repeat(400), '0.' + '1'.repeat(400), '--1', '1-1', '٣'].map((s) => [s]), [undefined], [null], [12], [[7]], [{}]);
go('Number', '(s) => Number(s)', ['4.5'], ...['', ' ', '1', '-1', '+1', '.5', '5.', '.', '1e3', '1e', '0x10', '0b11', '0o17', '-0x1', ' 12 ', '12px', '-0', 'Infinity', '-Infinity', 'infinity', '1_000', '9007199254740993', '0.1', '0.3', '1.7976931348623157e308', '2.2250738585072011e-308', '4.35', '123456789012345', '1234567890123456',
  '0.000000000000001', '999999999999999', '99999999.9999999', '1n'].map((s) => [s]), [undefined], [null], [[]], [[7]]);

// ---- typeof
const kinds = [1, 'a', null, undefined, true, {}, [], () => {}, class {}, Math.max, 5n, Symbol('q'), new Map(), new Proxy({}, {}), new Proxy(() => {}, {}), (() => {}).bind(), new Date(0), /x/, new String('s'), Object.create(null), new Uint8Array(1)];
go('typeof', '(v) => typeof v', ['a'], ...kinds.map((k) => [k]));
go('typeof object', '(v) => typeof v', [{ a: 1 }], ...kinds.map((k) => [k]));
go('typeof is', '(v) => (typeof v === "object" ? 1 : typeof v === "function" ? 2 : typeof v === "string" ? 3 : typeof v)', ['a'], ...kinds.map((k) => [k]));

// ---- what is just made
go('map new', '(k, v) => { const m = new Map(); m.set(k, v); const r = [m.has(k), m.get(k), m.size, m.get("no")]; m.x = 1; return [r, m.x, m.delete(k), m.size]; }', [1, 2], ['a', {}], [NaN, 1], [{}, 1], [undefined, 1]);
go('set new', '(k) => { const m = new Set(); const a = m.has(k); m.add(k); return [a, m.has(k), m.size, [...m]]; }', [1], ['a'], [NaN], [-0], [{}]);
go('weak new', '(k) => { const m = new WeakSet(), w = new WeakMap(); const a = m.has(k); m.add(k); w.set(k, 5); return [a, m.has(k), w.get(k), w.has(m)]; }', [{}], [[]], [1], ['a'], [null], [Symbol('s')]);
go('date new', '(t) => { const d = new Date(t); const r = [d.getTime(), d.toISOString()]; d.z = t; return [r, d.z, Object.keys(d)]; }', [0], [1e12], [NaN]);
go('create', '(p) => { const o = Object.create(p); const r = o.z; o.a = 1; o.b = 2; return [r, o.a, o.b, "z" in o, Object.keys(o)]; }', [{ z: 1 }], [null], [{ z: 2, set a(v) { this.c = v; } }], [[1, 2]], [function z() {}], [Object.freeze({ z: 1, a: 5 })], [undefined], [1]);
go('create same', '(p, v) => { const o = Object.create(p); o.a = v; return o.a + o.z; }', [Object.assign(Object.create(null), { z: 1 }), 2], [{ z: 5 }, 'x']);
go('entries', '(m) => { const it = m.entries(); const a = it.next(), b = it.next(); return [a, b, typeof it.next, String(it)]; }', [new Map([[1, 2]])], [new Map()], [new Set([1])], [[7]]);
go('sub', '(k) => { class M extends Map { get(k) { return ["sub", super.get(k)]; } } const m = new M(); m.set(k, 1); return [m.get(k), m instanceof M, m.size]; }', [1], ['a']);

// ---- keys that are stored just before they are read, and objects of all kinds
go('key set', '(o, c, k) => { o.key = k; o.node = c[o.key]; return o.node; }', [{ key: null }, [1, 2], 1], [{ key: null }, { a: 5 }, 'a'], [{ key: null }, { a: 5 }, 'b'], [{ key: null }, [1, 2], 'length'], [{ key: null }, 'abc', 1], [{ key: null }, [1], null], [{ key: null }, { null: 3 }, null], [{ key: null }, null, 1], [{ key: null }, new Uint8Array([3]), 0], [{ key: null }, { true: 1 }, true], [{ key: null }, [1, 2], -0], [{ key: null }, [1, 2], 0.5]);
go('key put', '(o, c, k, v) => { o.key = k; c[o.key] = v; return c; }', [{ key: null }, [1, 2], 1, 3], [{ key: null }, { a: 5 }, 'a', 1], [{ key: null }, { a: 5 }, 'b', 1], [{ key: null }, [1, 2], 5, 1], [{ key: null }, [1, 2], null, 1], [{ key: null }, {}, true, 1], [{ key: null }, [1, 2, 3], 'length', 1], [{ key: null }, null, 1, 1], [{ key: null }, Object.freeze([1]), 0, 2]);
const H = Object.prototype.hasOwnProperty;
globalThis.has_own = H;
const hasOdd = [[{ a: 1 }, 'a'], [{ a: 1 }, 'b'], [{ a: 1 }, 'toString'], [Object.create({ a: 1 }), 'a'], [[1, 2], 0], [[1, 2], 2], [[1, 2], 'length'], [hole, 1], ['abc', 1], ['abc', 'length'], ['abc', 3], [new Map(), 'size'], [Math.max, 'name'], [new Uint8Array(2), 1], [new Uint8Array(2), 2], [5, 'a'],
  [{ get a() { throw new Error('asked'); } }, 'a'], [new Proxy({ a: 1 }, {}), 'a'], [null, 'a'], [undefined, 'a'], [{ 1: 1 }, 1], [{ undefined: 1 }, undefined], [{ [Symbol.iterator]: 1 }, Symbol.iterator], [Object.fromEntries(Array.from({ length: 60 }, (_, i) => ['k' + i, i])), 'k7']];
go('has call', '(o, k) => has_own.call(o, k)', [{ a: 1, b: 2 }, 'b'], ...hasOdd);
go('has method', '(o, k) => o.hasOwnProperty(k)', [{ a: 1, b: 2 }, 'b'], ...hasOdd, [{ hasOwnProperty: () => 'mine' }, 'a']);
go('has own', '(o, k) => Object.hasOwn(o, k)', [{ a: 1, b: 2 }, 'b'], ...hasOdd);

// ---- names of values that are no objects
go('text name', '(s) => s.nothing_here', ['abc'], [5], [true], [Symbol('x')], [{ nothing_here: 1 }], [null]);
{
  const f = (s) => s.appears_later, g = (n) => n.appears_later;
  for (let i = 0; i < 3000; i++) { f('abc'); g(5); }
  say('appears before', () => [f('abc'), g(5)]);
  String.prototype.appears_later = 'on text'; say('appears on text', () => [f('abc'), g(5)]);
  Object.prototype.appears_later = 'on all'; say('appears on all', () => [f('abc'), g(5)]);
  delete String.prototype.appears_later; say('gone from text', () => [f('abc'), g(5)]);
  Object.defineProperty(String.prototype, 'appears_later', { get() { return typeof this; }, configurable: true }); say('getter', () => [f('abc'), g(5)]);
  delete String.prototype.appears_later; delete Object.prototype.appears_later; say('gone', () => [f('abc'), g(5)]);
}

// ---- properties of the global object
{
  globalThis.counter_x = 0;
  const set = new Function('v', 'globalThis.counter_x = v; return globalThis.counter_x;'), loose = new Function('v', 'counter_x = v; return counter_x;'), add = new Function('return ++globalThis.counter_x;');
  const strict = new Function('v', '"use strict"; globalThis.counter_x = v; return globalThis.counter_x;');
  const all = (n) => { for (const f of [set, loose, strict, add]) for (const v of [1, 'a', {}, 2.5]) say(`global ${n}`, f, v); };
  for (let i = 0; i < 3000; i++) { set(i); loose(i); strict(i); add(); }
  all('plain');
  Object.defineProperty(globalThis, 'counter_x', { writable: false }); all('fixed');
  Object.defineProperty(globalThis, 'counter_x', { writable: true, enumerable: false }); all('again');
  let seen; Object.defineProperty(globalThis, 'counter_x', { get: () => ['got', seen], set(v) { seen = v; } }); all('setter');
  delete globalThis.counter_x; all('deleted');
  for (let i = 0; i < 300; i++) globalThis['more_' + i] = i; all('many');
  Object.freeze(Object.assign(globalThis.box_x = {}, { a: 1 }));
  const big = {}; for (let i = 0; i < 2000; i++) big['p' + i] = i;
  const put = (o, v) => { o.p7 = v; o.p1999 = v; return [o.p7, o.p1999, o.fresh]; };
  for (let i = 0; i < 3000; i++) put(big, i);
  say('big', put, big, 'z'); delete big.p7; say('big deleted', put, big, 'y'); say('big order', () => Object.keys(big).at(-1)); Object.freeze(big); say('big frozen', put, big, 'x');
}

// ---- functions that are called by the short way
go('by call', '(f, o, a) => f.call(o, a)', [Array.prototype.at, [1, 2, 3], 1], [Array.prototype.at, [1, 2], -1], [Array.prototype.join, [1, 2], '-'], [String.prototype.at, 'abc', 1], [Array.prototype.unshift, [1], 2], [Map.prototype.get, {}, 1], [Object.prototype.toString, [], 1], [Array.prototype.at, null, 1]);
go('throws', '(s, n) => { try { return s.repeat(n); } catch (e) { return [e.name, e.message]; } finally { s = n; } }', ['ab', 2], ['ab', -1], ['ab', Infinity], ['', 2 ** 28], ['ab', 0], [null, 1]);
go('throws out', '(s, n) => s.repeat(n) + 1', ['ab', 2], ['ab', -1], ['ab', 1]);
go('calls back', '(a, f) => a.findIndex(f) + a.reduceRight((x, y) => x + y, 0)', [[1, 2, 3], (x) => x === 2], [[1, 2, 3], () => { throw new Error('inside'); }], [[1, 2, 3], 5], [[1, 2, 3], (x, i, a) => { a.length = 0; return false; }]);
go('deep', '(n) => { const f = (k) => (k === 0 ? [3, 1, 2] : f(k - 1).toSorted((a, b) => (k & 1 ? a - b : b - a))); return f(n); }', [3], [0], [60]);
{
  // objects that only a function in Blood holds while it calls back, with collections in between
  const waste = () => { let r = []; for (let i = 0; i < 300; i++) r.push({ i, s: 'x' + i }); return r.length; };
  const run = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Array.from([1, 2, 3], (x) => { waste(); return { x }; }).map((o) => { waste(); return { y: o.x }; }).reduce((t, o) => t + o.y, 0); return s; };
  say('held', run, 100);
  const down = (n) => { const o = { n, t: 't' + n }; if (n === 0) { let s = 0; for (let i = 0; i < 400; i++) s += waste(); return s; } const r = [n].map(() => down(n - 1))[0]; return o.n === n && o.t === 't' + n ? r + 1 : NaN; };
  say('held deep', down, 200);
}

// ---- regular expressions
const rx = [[/wor/, text], [/zzz/, text], [/w(or)/, text], [/(?<a>w)(o)?(x)?/, text], [/o/g, text], [/o/y, text], [/h/y, text], [/(?:)/, ''], [/./u, wide], [/i(s)/d, text]];
for (const m of ['test', 'exec']) {
  go(`rx ${m}`, `(r, s) => { /q(q)/.test("qq"); r.lastIndex = 0; const a = r.${m}(s); return [a, r.lastIndex, RegExp.$1, RegExp.lastMatch]; }`, [/wor/, text], ...rx, ...rx.map(([r]) => [r, 12.5]), [/x/, undefined]);
  go(`rx ${m} on`, `(r, s) => { const a = []; for (let i = 0; i < 4; i++) a.push(r.${m}(s), r.lastIndex); return a; }`, [/o/g, text], [/i/y, 'iib'], [/o/, text]);
}
go('rx match', '(s, r) => s.match(r)', [text, /wor/], ...rx.map(([r, s]) => [s, r]), [text, 'is'], [text, { [Symbol.match]: () => 'mine' }], [text]);
go('rx result', '(r, s) => { const m = r.exec(s); m.extra = 1; m.index++; const { groups, input } = m; return [Object.getOwnPropertyNames(m), groups, input, m.length, m.concat([1]), Array.isArray(m)]; }', [/w(or)/, text], [/(?<q>w)/, text], [/i(s)/d, text]);
{
  const t = (r, s) => r.test(s), e = (r, s) => r.exec(s), again = () => { say('rx own', () => [t(/wor/, text), e(/w(o)/, text), t(own, text), e(own, text)]); };
  const own = /wor/; for (let i = 0; i < 3000; i++) { t(own, text); e(own, text); }
  again();
  own.exec = () => { return Object.assign([], { index: 'mine' }); }; again(); own.exec = 5; again(); delete own.exec; again();
  own.lastIndex = { valueOf() { lines.push('asked'); return 0; } }; again();
  Object.defineProperty(own, 'lastIndex', { value: 3, writable: false }); again();
  const fixed = /o/g; Object.defineProperty(fixed, 'lastIndex', { writable: false }); say('rx fixed', t, fixed, text); say('rx fixed', t, fixed, 'none');
  Object.setPrototypeOf(own, { exec: () => null, __proto__: RegExp.prototype }); again(); Object.setPrototypeOf(own, RegExp.prototype); again();
  const was = RegExp.prototype.exec; RegExp.prototype.exec = function (s) { lines.push('called'); return was.call(this, s); }; again(); RegExp.prototype.exec = was; again();
  const fl = Object.getOwnPropertyDescriptor(RegExp.prototype, 'flags'); Object.defineProperty(RegExp.prototype, 'flags', { get: () => { lines.push('flags'); return 'y'; }, configurable: true }); say('rx flags', () => [text.match(/o/), text.replace(/o/, '0')]); Object.defineProperty(RegExp.prototype, 'flags', fl); say('rx flags', () => [text.match(/o/), text.replace(/o/, '0')]);
  Array.prototype[3] = 'seen'; say('rx holes', () => e(/w(x)?/, text)[3]); delete Array.prototype[3];
}

// ---- join
{
  const j = (a, x) => a.join(x), junk = () => { for (let i = 0; i < 300; i++) `${i}x`.repeat(9); return 'made'; };
  const loop = [1, 2]; loop.push(loop, [3, loop]);
  for (const a of [nums.slice(0, 21), [[1, [2, [3, -4.5]], []], 'x'], [{ toString: junk }, { toString: junk }, 1e21, 123456789012, 999999999, 1000000000, 4294967296, 0.1, 1e-7, 5e-324], hole, far, loop, [[]], [[], []], [null], [-0], [5], [5n, 6n], ['one'], [{ toString: null, valueOf: () => 'v' }],
    [new Date(NaN), /x/g, Symbol.name], [Symbol('s')], [{ toString() { throw new Error('no'); } }]]) for (const x of [undefined, '', '-', ', ', 0, null]) say('join', j, a, x);
  say('join shrinks', () => { const a = [1, { toString() { a.length = 1; return 'two'; } }, 3, 4]; return a.join(); });
  say('join grows', () => { const a = [1, { toString() { a.push(9, 9); a[2] = 'new'; return 'two'; } }, 3, 4]; return a.join(); });
  say('join nested', () => { let a = [1]; for (let i = 0; i < 200; i++) a = [a, i]; return String(a).length; });
  say('join many', () => { const a = Array.from({ length: 5000 }, (_, i) => [i, [-i / 4]]); const t = a.join(';'); return [t.length, t.slice(-40)]; });
  const was = Number.prototype.toString; Object.defineProperty(Number.prototype, 'toString', { value: () => 'mine', configurable: true, writable: true }); say('join own numbers', j, [1, 2.5]); Number.prototype.toString = was;
}

// ---- matchAll
{
  const all = (t, r) => { const out = []; for (const m of t.matchAll(r)) out.push([...m, m.index]); return out; }, list = (t, r) => [...t.matchAll(r)].length, from = (t, r) => Array.from(t.matchAll(r), (m) => m[0]);
  const cases = [['a1b22c333', /[a-z](\d+)/g], ['abc', /x*/g], ['', /x*/g], [wide, /(?:)/gu], [wide, /(?:)/g], ['aab', /a/gy], ['baa', /a/gy], ['k=v;l=w', /(?<k>\w)=(?<v>\w)/g], ['abc', 'b'], ['abc', /b/]];
  for (let i = 0; i < 300; i++) for (const [t, r] of cases) for (const f of [all, list, from]) { try { f(t, r); } catch {} }
  const again = (n) => { for (const [t, r] of cases) for (const f of [all, list, from]) say(`matchAll ${n}`, f, t, r); };
  again('usual');
  const r = /b/g; for (const l of [2, 1.5, -1, '2', NaN, 9, 2 ** 40, { valueOf() { lines.push('asked'); return 2; } }]) { r.lastIndex = l; say('matchAll last', () => [all('abab', r), typeof r.lastIndex]); }
  const it = 'aXbX'.matchAll(/X/g); say('matchAll steps', () => [it[Symbol.toStringTag], it.next().value.index, it.next().value.index, it.next(), it.next(), [...it]]);
  say('matchAll one', () => 'aXbX'[Symbol.iterator] && [.../X/[Symbol.matchAll]('aXbX')].map((m) => m.index));
  const proto = Object.getPrototypeOf(it), next = proto.next;
  proto.next = function () { lines.push('next'); return next.call(this); }; again('own next'); proto.next = next; again('back');
  const own = /b/g; own.exec = function (t) { lines.push('exec'); return RegExp.prototype.exec.call(this, t); }; say('matchAll exec', all, 'abab', own);
  const kind = Object.getOwnPropertyDescriptor(RegExp, Symbol.species); Object.defineProperty(RegExp, Symbol.species, { get() { lines.push('species'); return kind.get.call(this); }, configurable: true }); say('matchAll species', all, 'abab', /b/g); Object.defineProperty(RegExp, Symbol.species, kind);
  const was = RegExp.prototype.exec; RegExp.prototype.exec = function (t) { const m = was.call(this, t); lines.push(`${m}`); return m; }; say('matchAll proto', all, 'abab', /b/g); RegExp.prototype.exec = was; say('matchAll proto', all, 'abab', /b/g);
}

for (const m of ['matchAll', 'replaceAll']) for (const r of [/a/, { [Symbol.match]: 1, flags: null }, { [Symbol.match]: 1, flags: 'i' }]) say(`${m} not global`, () => 'aba'[m](r, 'x'));

// ---- groupBy
{
  const by = (v, f) => Object.groupBy(v, f), byMap = (v, f) => Map.groupBy(v, f), odd = (x) => x & 1, id = (x) => x;
  const gone = { [Symbol.iterator]() { let i = 0; return { next: () => ({ value: i++, done: i > 4 }), return() { lines.push('closed'); return {}; } }; } };
  for (const g of [by, byMap]) {
    for (const v of [[1, 2, 3, 4], [], hole, 'hallo', new Set([1, 2, 1]), new Map([[1, 2]]), new Uint8Array([3, 4]), gone, null, 5, {}]) for (const f of [odd, id, (x, i) => (i === 2 ? -0 : 0), () => null, () => '1', () => Symbol.iterator, (x, i) => { if (i === 1) throw new Error('second'); return i; }, () => ({ toString() { throw new Error('key'); } }), undefined]) say('groupBy', g, v, f);
    say('groupBy grows', () => { const a = [1, 2, 3]; return g(a, (x) => { if (a.length < 9) a.push(x); return x; }); });
    say('groupBy shrinks', () => { const a = new Set([1, 2, 3]); return g(a, (x) => { a.delete(x + 1); return x; }); });
    const ap = Object.getPrototypeOf([][Symbol.iterator]()); ap.return = () => { lines.push('returned'); return {}; };
    say('groupBy return', g, [1, 2], () => { throw new Error('first'); }); delete ap.return;
    const it = Array.prototype[Symbol.iterator]; Array.prototype[Symbol.iterator] = function* () { yield 'own'; }; const r = attempt(g, [1, 2], id); Array.prototype[Symbol.iterator] = it; say('groupBy own', () => r);
  }
}

// ---- toSorted
{
  const less = (a, b) => a - b, more = (a, b) => b - a, odd = (a, b) => a > b, sorted = (a, f) => { const r = a.toSorted(f); return [r, r === a, a]; }, rand = (n) => { let x = 7; return Array.from({ length: n }, () => (x = (x * 1103515245 + 12345) % 2147483648) % 97); };
  const lists = [[3, 1, 2], [], [1], [2, 1], rand(9), rand(40), rand(300), [3, undefined, 1], hole, far, ['b', 'a', 'C'], [1.5, -0, 0, NaN]];
  for (let i = 0; i < 200; i++) for (const a of lists) for (const f of [less, more, odd]) sorted(a, f);
  for (const a of lists) for (const f of [less, more, odd, undefined, (a, b) => `${b - a}`, () => NaN, null, {}]) say('toSorted', sorted, a, f);
  say('toSorted same', () => { const a = rand(500), f = (x, y) => (x >> 2) - (y >> 2); return JSON.stringify(a.toSorted(f)) === JSON.stringify([...a].sort(f)); });
  say('toSorted changes', () => { const a = [3, 1, 2]; return [a.toSorted((x, y) => { a.length = 0; return x - y; }), a]; });
  const throws = () => { throw new Error('mine'); }, trace = (f) => { try { f(); } catch (e) { return e.stack.split('\n').slice(1, 4).map((l) => l.replace(/(at |\()[^ (]*[/\\]/, '$1').replace(/:\d+/g, '').trim()); } };
  for (let i = 0; i < 300; i++) { trace(() => [2, 1].toSorted(throws)); trace(() => [2, 1].sort(throws)); }
  say('toSorted trace', () => [trace(() => [2, 1].toSorted(throws)), trace(() => [2, 1].sort(throws))]);
}

// ---- what RegExp.prototype has is replaced by a plain store, before machine code knows it
{
  const was = RegExp.prototype.exec, r = /b/g, use = { replace: () => 'abab'.replace(r, ''), match: () => 'abab'.match(r), test: () => /b/.test('ab'), search: () => 'abab'.search(r), split: () => 'abab'.split(/b/), matchAll: () => [...'abab'.matchAll(r)].length, replaceAll: () => 'abab'.replaceAll(r, 'x') };
  for (const k in use) for (let i = 0; i < 2; i++) {
    let n = 0;
    use[k](); RegExp.prototype.exec = function (t) { n++; return was.call(this, t); }; say(`own exec ${k}`, () => [use[k](), n]);
    RegExp.prototype.exec = was; say(`own exec ${k} back`, () => [use[k](), n]);
  }
}

// ---- after the functions are others
{
  const a = [1, 2, 3], use = { at: (o) => o.at(0), unshift: (o) => { const b = [...o]; b.unshift(7); return b.length; }, indexOf: (o) => 'abc'.indexOf('c', 1), max: () => Math.max(1, 2, 3), sign: () => Math.sign(-4), last: () => 'abc'.lastIndexOf('b'), has: (o) => H.call(o, 0), get: () => new Map([[1, 2]]).get(1) };
  const each = (n) => { for (const k in use) say(`${n} ${k}`, use[k], a); };
  for (let i = 0; i < 3000; i++) for (const k in use) use[k](a);
  each('before');
  const kept = [];
  for (const [o, k] of [[Array.prototype, 'at'], [Array.prototype, 'unshift'], [String.prototype, 'indexOf'], [String.prototype, 'lastIndexOf'], [Math, 'max'], [Math, 'sign'], [Map.prototype, 'get'], [Function.prototype, 'call']]) {
    kept.push([o, k, Object.getOwnPropertyDescriptor(o, k)]);
    Object.defineProperty(o, k, { value: () => `other ${k}`, configurable: true, writable: true });
    if (k !== 'call') each(k);
  }
  const mine = Object.keys(use).map((k) => { try { return use[k](a); } catch (e) { return e.name; } });
  for (const [o, k, d] of kept.reverse()) Object.defineProperty(o, k, d);
  say('all others', () => mine);
  each('back');
  // an array whose prototype has elements, for unshift
  Object.defineProperty(Array.prototype, 3, { set() { lines.push('set 3'); }, get: () => 'p3', configurable: true });
  say('unshift trap', () => { const b = [1, 2, 3]; b.unshift(0); return [b.length, Object.keys(b)]; }); delete Array.prototype[3];
  say('unshift no trap', () => { const b = [1, 2, 3]; b.unshift(0); return b; });
}

if (process.argv[2] === '--print') console.log(lines.join('\n'));
else {
  const want = require('fs').readFileSync(__filename.replace(/js$/, 'txt'), 'utf8').trimEnd().split('\n'), have = lines.join('\n').split('\n');
  let bad = 0;
  for (let i = 0; i < Math.max(want.length, have.length); i++) if (want[i] !== have[i] && bad++ < (process.argv[2] ?? 10)) console.log(`line ${i + 1}\n  Node ${want[i]}\n  bode ${have[i]}`);
  if (bad > 0) { console.log(`${bad} of ${want.length} lines differ`); process.exitCode = 1; }
}
