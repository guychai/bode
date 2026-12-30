// Typed arrays read and written outside their elements, where that happens often, and keys such as -1 of other objects.
const say = (...a) => console.log(a.map((x) => typeof x === 'string' ? x : Object.is(x, -0) ? '-0' : typeof x === 'bigint' ? x + 'n' : String(x)).join(' '));
const KINDS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
const of = (K, n = 8) => { const a = new K(n); for (let i = 0; i < n; i++) a[i] = i % 3 === 0 ? -i * 37 : i * 40000.5; if (a instanceof Float64Array) a[1] = NaN; return a; };
// (what is on the prototypes under such names is not looked at)
Object.prototype['-1'] = 'wrong'; Uint8Array.prototype['1.5'] = 'wrong'; Object.prototype['4294967295'] = 'wrong';
for (const K of KINDS) {
  const a = of(K), past = (a, n) => { let s = 0, none = 0; for (let i = -2; i < n; i++) { const v = a[i]; if (v === undefined) none++; else if (v === v) s += v; } return s + ':' + none; };
  let r; for (let k = 0; k < 400; k++) r = past(a, 10);
  const ends = (a) => { let i = 0, n = 0; while (a[i] !== undefined) { n += a[i] | 0; i++; } return n + ':' + i; };
  let e; for (let k = 0; k < 400; k++) e = ends(a);
  const put = (a, n, v) => { for (let i = -2; i < n; i++) a[i] = v + i; return a.join(); };
  let p; for (let k = 0; k < 400; k++) p = put(a, 11, k);
  say(K.name, r, e, p);
}
// one place, all kinds
const all = [...KINDS.map((K) => of(K)), [1, , 3], { 3: 'three', '-1': 'own' }, 'abcdef', new BigInt64Array(8).fill(7n), new Float16Array(8).fill(1.5)];
const keys = [0, 3, 7, 8, -1, -0, 1.5, NaN, Infinity, 2 ** 31, 2 ** 32 - 1, 2 ** 32, 2 ** 53, -1e30, '3', '8', '-1', '-0', '1.5', 'length', 'x'];
const read = (o, k) => o[k], has = (o, k) => k in o, own = (o, k) => Object.hasOwn(o, k), mirror = (o, k) => Reflect.get(o, k), late = (o, k) => o?.[k];
for (let r = 0; r < 60; r++) for (const o of all) for (const k of keys) { read(o, k); late(o, k); if (typeof o === 'object') { has(o, k); own(o, k); mirror(o, k); } }
for (const o of all) say(o.constructor.name, '|', keys.map((k) => String(read(o, k))).join(' '), '|', typeof o === 'object' ? keys.map((k) => +has(o, k) + '' + +own(o, k) + +(mirror(o, k) === read(o, k))).join(' ') : keys.map((k) => +(late(o, k) === read(o, k))).join(''));
const last = (l) => l[l.length - 1]; for (let r = 0; r < 500; r++) { last([]); last([1]); last(''); last(new Uint8Array(0)); }
say(last([]), last([5]), last(''), last(new Uint8Array(0)), last(new Uint8Array(2)));
delete Object.prototype['-1']; say(last([]), last([5]), last(''), last(new Uint8Array(0)));
// what is stored outside becomes a number all the same
let asked = 0; const sly = { valueOf() { asked++; return 5; } };
const store = (a, i, v) => { a[i] = v; return a[i]; };
for (let r = 0; r < 300; r++) for (const i of [2, 8, -1, 1.5]) store(all[r % 9], i, r);
say(store(all[1], 8, sly), store(all[1], -1, sly), store(all[1], 1.5, sly), store(all[1], NaN, sly), store(all[1], 2 ** 40, sly), store(all[1], 1, sly), asked);
for (const v of [1n, Symbol()]) for (const i of [8, -1, 1.5]) try { store(all[1], i, v); say('stored'); } catch (e) { say(e.name + ': ' + e.message); }
try { store(all[12], -1, 5); } catch (e) { say(e.name + ': ' + e.message); }
say(Object.keys(all[1]).join(), store(all[12], 9, 5n), store(all[12], 1, 5n));
// buffers that go away or become shorter
const sum = (a) => { let s = 0, n = 0; for (let i = 0; i < 9; i++) { const v = a[i]; if (v === undefined) n++; else s += v; } return s + ':' + n; };
const buf = new ArrayBuffer(16, { maxByteLength: 32 }), whole = new Uint8Array(buf), fixed = new Uint8Array(buf, 4, 8), gone = new Uint8Array(8).fill(3);
whole.fill(2);
for (let r = 0; r < 400; r++) { sum(gone); sum(fixed); sum(whole); }
say(sum(gone), sum(fixed), sum(whole)); buf.resize(8); structuredClone(gone.buffer, { transfer: [gone.buffer] }); say(sum(gone), sum(fixed), sum(whole)); buf.resize(20); say(sum(gone), sum(fixed), sum(whole));
const one = (a, i) => a[i]; for (let r = 0; r < 3000; r++) one(whole, r % 24); say(one(whole, 3), one(whole, 19), one(whole, 20)); buf.resize(2); say(one(whole, 1), one(whole, 3), one(fixed, 0));
