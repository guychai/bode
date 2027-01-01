// Finds what leaves machine code each time and never gets better code: such a fault gives right values and only takes time, so that no other test sees it.
//   node tools/exittest.mjs [--bin PATH] [--list] [TEXT...]
// Small functions run many times with BODE_JIT=log, which counts how often each place is left and tells when a function is given up. tests/exits/stays.txt has those that are left in at least one of ten
// rounds or outdate all machine code of the program again and again, each under its reason. One that is not in there is a failure, and so is one in there that is gone.
// --list prints them as they stand in that file, with TEXT only for the functions whose name contains it.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..'), args = process.argv.slice(2), texts = [];
let bin = resolve(root, 'bode'), list = false;
while (args.length) { const a = args.shift(); if (a === '--bin') bin = resolve(args.shift()); else if (a === '--list') list = true; else texts.push(a); }

const ROUNDS = 30000;
/** So often a function may outdate all machine code of the program. */
const CHANGES = 10;
// (the table of places grows while this one runs, and each entry is missed once before: in the usual rounds that alone is half of what is allowed. 600 prototypes with 8 names
// are more than the 4,096 entries that it starts with, so fewer would not test that it grows)
const LONGER = { 'names of 600 prototypes': 10 * ROUNDS };
const programs = new Map();

// a value out of an object or array that the same machine code has just made, and what is done with it
const MAKERS = {
  int: '(x) => ({ h: x, l: x | 0 })', wide: '(x) => ({ h: x, l: (x >>> 0) + 3e9 })', double: '(x) => ({ h: x, l: x * 0.5 + 0.25 })', element: '(x) => [x, x | 0]',
  string: "(x) => ({ h: x, l: 'a' + (x & 7) })", boolean: '(x) => ({ h: x, l: x > 5 })', object: '(x) => ({ h: x, l: { q: x } })',
};
const KINDS = ['Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array'];
const USES = {
  ...Object.fromEntries(KINDS.map((k) => [`into ${k}`, [`const T = new ${k}(8);`, 'T[i & 7] = v']])),
  'into array': ['const A = [1, 2, 3, 4, 5, 6, 7, 8];', 'A[i & 7] = v'], '| 0': ['', 's = v | 0'], '>>> 0': ['', 's = v >>> 0'], '+ 1': ['', 's = v + 1'], '* 3': ['', 's = v * 3'], imul: ['', 's = Math.imul(v, 3)'],
  '-': ['', 's = -v'], '<': ['', 's = v < 9 ? 1 : 2'], '===': ['', 's = v === 9 ? 1 : 2'], '!= null': ['', 's = v != null ? 1 : 2'], '!': ['', 's = !v'], 'as property': ['const O = { p: 1 };', 'O.p = v'],
  'as index': ['const A = [1, 2, 3, 4, 5, 6, 7, 8];', 's = A[v]'], '? :': ['', 's = v ? 1 : 2'], typeof: ['', 's = typeof v'], template: ['', 's = `${v}`'], max: ['', 's = Math.max(v, 1)'], floor: ['', 's = Math.floor(v)'],
  '++': ['', 'v++; s = v'], 'as argument': ['const id = (x) => x;', 's = id(v)'], 'as key': ['const M = {};', 'M[v] = 1'], switch: ['', 'switch (v) { case 1: s = 1; break; default: s = 2 }'], '??': ['', 's = v ?? 1'],
  'into literal': ['', 's = [v]'], 'as variable': ['let e;', 'e = v'], '.length': ['', 's = v.length'], '?.': ['', 's = v?.q'],
};
for (const [m, make] of Object.entries(MAKERS)) {
  for (const [u, [before, use]] of Object.entries(USES)) programs.set(`${m} ${u}`, `${before} const f = ${make}; let s = 0; function a(i) { let v = f(i)${m === 'element' ? '[1]' : '.l'}; ${use}; }`);
}

const MANY = 'Array.from({ length: 10 }, (_, k) => ({ ["p" + k]: 1,';
const OTHERS = {
  // (`g` is a part of all of them, and what it does here was not done when their code was made)
  'part of a hundred functions': `let s = 0; const H = [${Array.from({ length: 8 }, (_, k) => `(x) => x + ${k}`)}]; function g(x) { return x >= 1000 ? H[x & 7](x) : x; } const F = [${Array.from({ length: 100 }, (_, k) => `function (x) { return g(x) + ${k}; }`)}]; for (const f of F) for (let i = 0; i < 3000; i++) f(i & 511); function a(i) { s += F[i % 100](2000); }`,
  // (the first object after there was no more room for one is the interpreter's: the rest of the literal need not be)
  'literal without room': "const a = (() => { let s; class E { constructor(type, o = undefined) { if (arguments.length === 0) throw 1; s = { type: `${type}`, b: !!o?.b, c: !!o?.c, d: 1, e: null, f: 2 }; } } const O = { c: 1 }; return (i) => { new E('x', i < 8000 ? undefined : O); return s; }; })();",
  // (the field of a new object is null when the code for the sum is made, the second time after 300,000 calls)
  'sum with a field that was null': "let s = 0; class T { constructor() { this.after = 10; this.start = null; } } const clock = { read() { try { return [5].reduce((a, b) => a + b, 1); } finally { } } }; function go(t) { t.start = clock.read(); return t.start + t.after; } function a(i) { for (let k = 0; k < 30; k++) s += go(new T()) > 5 ? 1 : 0; }",
  // (the place has seen 24 shapes before the first text comes)
  'property of all kinds': 'const has = (x) => x && typeof x.then === "function"; let s = 0; for (let k = 0; k < 24; k++) { const o = { ["p" + k]: 1, z: k }; for (let i = 0; i < 3000; i++) if (has(o)) s++; } const V = ["abc", 5, true, { q: 1 }, { r: 1 }, [1], "x", { t: 1 }]; function a(i) { if (has(V[i & 7])) s++; }',
  // (each of 70 places meets two shapes, which takes more pieces than a function has room for, and then something comes that none of them is for)
  'function without room for pieces': `const f = new Function('o', 'k', 'let s = 0; ${Array.from({ length: 70 }, (_, k) => `if (k === ${k}) s += o.a${k} ?? 1;`).join(' ')} return s + o.z;'); const T = Array.from({ length: 70 }, (_, k) => [{ ['a' + k]: 1, z: 1 }, { q: 1, ['a' + k]: 'x', z: 2 }]); let s = 0; (() => { for (let i = 0; i < 300000; i++) s += f(T[i % 70][(i / 70 | 0) % 2], i % 70).length ?? 0; })(); const L = { y: 1, x: 2, z: 5 }; function a(i) { s += f(L, 99); }`,
  'tag of bytes, buffers and maps': 'const V = [new Uint8Array(3), new ArrayBuffer(2)], M = new Map(); let s = 0; const tag = (v) => Object.prototype.toString.call(v); function a(i) { s += tag(V[i & 1]).length + Object.prototype.toString.call(M).length; }',
  // (two names of the same class must not push each other out of the table of places)
  'instanceof with classes made anew': 'const make = () => { class M { constructor(k) { this.k = k; } } return class extends M {}; }, L = []; let s = 0; for (let i = 0; i < 3000; i++) { const C = make(), o = new C(1); for (let k = 0; k < 20; k++) if (o instanceof C) s++; if (i >= 2936) L.push([C, o]); } function a(i) { const l = L[i & 63]; if (l[1] instanceof l[0]) s++; }',
  // (more than the table of places has room for at first. Each place meets all of them twice, before and after the table has grown)
  'names of 600 prototypes': 'const L = Array.from({ length: 600 }, (_, k) => Object.create(JSON.parse(`{"m":1,"n":1,"o":2,"p":3,"t":4,"u":5,"v":6,"w":7,"q${k}":1}`))); let s = 0; function a(i) { const o = L[i % 600]; s += o.m + o.n + o.o + o.p + o.t + o.u + o.v + o.w; }',
  'tag of nine kinds': 'const V = [new Uint8Array(3), new ArrayBuffer(2), new Map(), new Set(), {}, [1], "a", 5, () => 1]; let s = 0; function a(i) { s += Object.prototype.toString.call(V[i % 9]).length; }',
  'fields for many classes': "let s; class B { x = 1; #y = 2; z; constructor() { this.w = 3; } } const K = Array.from({ length: 30 }, () => class extends B {}); function a(i) { s = new K[i % 30](); }",
  'super of a mixin with lists of all lengths': "let s; class B { constructor(...m) { this.n = m.length; } } const Mix = (Base) => class extends Base { constructor(...m) { super(...m); this.k = 1; } }; const K = Array.from({ length: 30 }, () => class extends Mix(B) { constructor(...m) { super(...m); } }), L = Array.from({ length: 9 }, (_, n) => Array(n).fill(n)); function a(i) { s = new K[i % 30](...L[i % 9]); }",
  'hundred literals of regular expressions': `let s; function a(i) { ${Array.from({ length: 100 }, (_, k) => `s = /r${k}/;`).join(' ')} }`,
  'values of nine objects': "const O = { t: { y: 0, z: 0 } }; for (const k of 'abcdefgh') O[k] = { z: 1 }; let s = 0; function g(a, b, c, d, e, f, h, j, t) { t.y = 1; return a; } function a(i) { s += O.a.z + O.b.z + O.c.z + O.d.z + O.e.z + O.f.z + O.g.z + O.h.z + O.t.z; return g(O.a, O.b, O.c, O.d, O.e, O.f, O.g, O.h, O.t); }",
  // (two lists that change places, and so many others that the number of their elements has no register when paths meet)
  'lists that are merged from one into the other': 'const L = Array.from({ length: 20 }, (_, k) => k * 37 % 101 / 2), merge = (a, f) => { const n = a.length, b = [], c = [], lows = [0], highs = [n], steps = [0]; for (let i = 0; i < n; i++) { const x = a[i]; b.push(x); c.push(x); } for (let k = 0; k >= 0;) { const low = lows[k], high = highs[k], mid = low + ((high - low) >> 1), step = steps[k]++; if (step === 2) { const from = k & 1 ? b : c, to = k & 1 ? c : b; let l = low, r = mid; for (let i = low; i < high; i++) { if (l < mid) { const x = from[l]; if (r < high) { const y = from[r]; if (+f(x, y) > 0) { to[i] = y; r++; continue; } } to[i] = x; l++; } else to[i] = from[r++]; } k--; } else if (step === 0 ? mid - low > 1 : high - mid > 1) { k++; lows[k] = step === 0 ? low : mid; highs[k] = step === 0 ? mid : high; steps[k] = 0; } } return b; }; let s = 0; function a(i) { if (i % 20 === 0) s += merge(L, (x, y) => x - y)[3]; }',
  'write two kinds of views': 'const A = [new Uint8Array(8), new Float64Array(8)]; function a(i) { A[i & 1][i & 7] = i; }',
  'write four kinds of views': 'const A = [new Uint8Array(8), new Float64Array(8), new Int32Array(8), new Uint16Array(8)]; function a(i) { A[i & 3][i & 7] = i; }',
  'read two kinds of views': 'let s = 0; const A = [new Uint8Array(8), new Float64Array(8)]; function a(i) { s += A[i & 1][i & 7]; }',
  'read four kinds of views': 'let s = 0; const A = [new Uint8Array(8), new Float64Array(8), new Int32Array(8), new Uint16Array(8)]; function a(i) { s += A[i & 3][i & 7]; }',
  'read array or view': 'let s = 0; const A = [[1, 2, 3, 4, 5, 6, 7, 8], new Float64Array(8)]; function a(i) { s += A[i & 1][i & 7]; }',
  'write array or view': 'const A = [[1, 2, 3, 4, 5, 6, 7, 8], new Float64Array(8)]; function a(i) { A[i & 1][i & 7] = i; }',
  'write integer or double': 'const A = new Float64Array(8); function a(i) { A[i & 7] = i & 1 ? i : i / 3; }',
  'write double into integers': 'const A = new Uint32Array(8); function a(i) { A[i & 7] = i & 1 ? i : i / 3; }',
  'write large into integers': 'const A = new Uint32Array(8); function a(i) { A[i & 7] = i & 1 ? i : i + 4e9; }',
  'write undefined into view': 'const A = new Float64Array(8); function a(i) { A[i & 7] = undefined; }',
  'read behind view': 'let s = 0; const A = new Uint8Array(8); function a(i) { if (A[i & 15] === undefined) s++; }',
  'write behind view': 'const A = new Uint8Array(8); function a(i) { A[i & 15] = 1; }',
  'read behind array': 'let s = 0; const A = [1, 2, 3]; function a(i) { if (A[i & 7] === undefined) s++; }',
  'read index -1': 'let s = 0; const A = [1, 2, 3]; function a(i) { if (A[(i & 3) - 1] === undefined) s++; }',
  'length of many': 'let s = 0; const A = [new Uint8Array(8), new Float64Array(8), [1], new Int32Array(8), "abc"]; function a(i) { s += A[i % 5].length; }',
  'write Float16Array': 'const A = new Float16Array(8); function a(i) { A[i & 7] = i; }',
  'write BigInt64Array': 'const A = new BigInt64Array(8); function a(i) { A[i & 7] = 5n; }',
  'read BigInt64Array': 'let s = 0n; const A = new BigInt64Array(8); function a(i) { s = A[i & 7]; }',
  'text and number': 'let s = ""; function a(i) { s = "a" + i; }',
  'text and double': 'let s = ""; function a(i) { s = "a" + i / 3; }',
  '* of many types': 'let s = 0; const V = [1, 2.5, "3", true, null]; function a(i) { s = V[i % 5] * 2; }',
  '| of many types': 'let s = 0; const V = [1, 2.5, "3", true, undefined]; function a(i) { s = V[i % 5] | 0; }',
  '< of many types': 'let s = 0; const V = [1, 2.5, "3", true, undefined]; function a(i) { s = V[i % 5] < 2; }',
  'undefined and a number': 'let s = 0, none; const add = (a, b) => a + b; function a(i) { s = add(none, i); }',
  'a number and undefined': 'let s = 0, none; const add = (a, b) => a + b; function a(i) { s = add(i, none); }',
  'number or undefined and a number': 'let s = 0; const add = (a, b) => a + b, V = [1, undefined, 2.5]; function a(i) { s = add(V[i % 3], i); }',
  'key of two types': 'let s = 0; const O = { a: 1, 1: 2 }; function a(i) { s = O[i & 1 ? "a" : 1]; }',
  'key is a double': 'let s = 0; const O = { "1.5": 1 }; function a(i) { s = O[1.5]; }',
  'map of names': 'const O = {}; function a(i) { O["k" + (i & 1023)] = i; }',
  'map of numbers': 'const O = {}; function a(i) { O[i & 1023] = i; }',
  'for in': 'let s = 0; const O = { a: 1, b: 2 }; function a(i) { for (const k in O) s += O[k]; }',
  'for in, own': 'let s = 0; class Q { a = 1; b = 2; } const O = new Q(); function a(i) { for (const k in O) if (O.hasOwnProperty(k)) s += O[k]; }',
  delete: 'const O = { b: 1 }; function a(i) { O.a = i; delete O.a; }',
  'throw and catch': 'let s = 0; function a(i) { try { if (i & 1) throw i; s++; } catch (e) { s += e; } }',
  'spread': 'let s = 0; const x = [1, 2]; function a(i) { s = [...x, i].length; }',
  'spread of object': 'let s = 0; const x = { a: 1 }; function a(i) { s = { ...x, i }; }',
  'getters of many': `let s = 0; const V = ${MANY} get q() { return k; } })); function a(i) { s += V[i % 10].q; }`,
  'setters of many': `const V = ${MANY} set q(v) { this.z = v; } })); function a(i) { V[i % 10].q = i; }`,
  'setters by key': 'class S { set q(v) { this.z = v; } set r(v) { this.y = v; } } const V = new S(), K = ["q", "r"]; function a(i) { V[K[i & 1]] = i; }',
  'setters whose value is used': 'let s = 0; class S { set q(v) { this.z = v; } } const V = new S(), f = (k, v) => V[k] = v, g = (v) => V.q = v; function a(i) { s += f("q", i) + g(i); }',
  'setters that hand on': 'const P = {}; for (const n of ["q", "r"]) Object.defineProperty(P, n, { set(v) { return this.t[n] = v; } }); class S { set q(v) { this.z = v; } set r(v) { this.y = v; } } const O = Object.create(P); O.t = new S(); function a(i) { O.q = i; O.r = i; }',
  'methods of many': `let s = 0; const V = ${MANY} m() { return k; } })); function a(i) { s += V[i % 10].m(); }`,
  'default of parameter': 'let s = 0; function g(x, y = x + 1) { return x + y; } function a(i) { s = g(i) + g(i, 2); }',
  arguments: 'let s = 0; function g() { return arguments.length; } function a(i) { s = g(i, 1, 2); }',
  'rest parameter': 'let s = 0; function g(...r) { return r.length; } function a(i) { s = g(i, 1, 2); }',
  new: 'let s; class Q { constructor(x) { this.x = x; } } function a(i) { s = new Q(i); }',
  super: 'let s; class Q { constructor(x) { this.x = x; } } class R extends Q { constructor(x) { super(x); this.y = 1; } } function a(i) { s = new R(i); }',
  Map: 'let s = 0; const M = new Map([[1, 2]]); function a(i) { s += M.get(i & 1) ?? 0; }',
  instanceof: 'let s = 0; class Q {} const q = new Q(); function a(i) { s += q instanceof Q ? 1 : 0; }',
  'switch of text': 'let s = 0; const V = ["a", "b", "c"]; function a(i) { switch (V[i % 3]) { case "a": s++; break; case "b": s += 2; break; default: s += 3; } }',
  'symbol as condition': 'let s = 0; const V = [Symbol(), undefined]; function a(i) { s += V[i & 1] ? 1 : 2; }',
  'typeof a symbol': 'let s = 0; const V = [Symbol(), 1]; function a(i) { if (typeof V[i & 1] === "symbol") s++; }',
  'pop of nothing': 'let s = 0; const A = []; function a(i) { if (A.pop() === undefined) s++; }',
  'shift of nothing': 'let s = 0; const A = []; function a(i) { if (A.shift() === undefined) s++; }',
  'flatMap to lists': 'let s = 0; const V = [1, 2]; function a(i) { s += V.flatMap((x) => [x, i]).length; }',
  'flatMap to some': 'let s = 0; const V = [1, 2, 3]; function a(i) { s += V.flatMap((x) => x & 1 ? [] : [x]).length; }',
  'flatMap to values': 'let s = 0; const V = [1, 2]; function a(i) { s += V.flatMap((x) => x + i).length; }',
  'splice out': 'const V = [1, 2, 3, 4]; function a(i) { V.splice(1, 1); V.push(i); }',
  'splice, used': 'let s; const V = [1, 2, 3, 4]; function a(i) { s = V.splice(i & 3, 1)[0]; V.push(i); }',
  'word to text': 'let s; function a(i) { s = "is " + (i > 5) + `${i > 7}` + String(i > 9); }',
  'text == number': 'let s = 0; const V = ["1", "2"]; function a(i) { if (V[i & 1] == 1) s++; }',
  'text > number': 'let s = 0; const V = ["1", "2"]; function a(i) { if (V[i & 1] > 1) s++; }',
  'text * number': 'let s = 0; const V = ["1", "2"]; function a(i) { s += V[i & 1] * 2; }',
  'number + boolean': 'let s = 0; function a(i) { s += (i > 5) + (i & 1); }',
  'toString.call': 'let s = 0; const V = [1, 2]; function a(i) { if (Object.prototype.toString.call(V) === "[object Array]") s++; }',
  'getTime': 'let s = 0; const D = new Date(5); function a(i) { s += D.getTime(); }',
  'date - date': 'let s = 0; const D = new Date(5), E = new Date(9); function a(i) { s += E - D; if (E > D) s++; }',
  'splice in': 'const V = [1, 2, 3, 4]; function a(i) { V.splice(1, 0, i); V.pop(); }',
  'filter(Boolean)': 'let s = 0; const V = ["a", "", {}, 0]; function a(i) { s = V.filter(Boolean).length; }',
  'parseInt of a number': 'let s = 0; function a(i) { s = parseInt(i / 3 + 1, 10); }',
  'Math.random': 'let s = 0; function a(i) { s = Math.random(); }',
  'slice of arguments': 'let s = 0; function g() { return Array.prototype.slice.call(arguments, 1); } function a(i) { s = g(i, 1, 2).length; }',
  'for…in over a list': 'let s = 0; const A = [1, 2, 3]; function a(i) { for (const k in A) s += A[k]; }',
  'for…in over indexes': 'let s = 0; const O = { 1: 1, 2: 2, x: 3 }; function a(i) { for (const k in O) s += O[k]; }',
  'spread perhaps': 'let s; function a(i) { s = { a: 1, ...(i & 1 && { b: 2 }) }; }',
  'spread of one or none': 'let s; function a(i) { s = { a: 1, ...(i & 1 ? { b: i } : {}) }; }',
  'spread left out': 'let s; const M = [undefined, { b: 1 }]; function g(more) { return { a: 1, ...more }; } function a(i) { s = g(M[i & 1]); }',
  'key that is a number text': 'let s = 0; const O = { a: 1, 5: 2 }; function a(i) { s += O["5"]; }',
  'keys that are number texts': 'let s = 0; const O = { a: 1, 5: 2, 7: 3 }, K = ["5", "7", "a"]; function a(i) { s += O[K[i % 3]]; }',
  parseFloat: 'let s = 0; const V = ["1.5", "2", "3px"]; function a(i) { s += parseFloat(V[i % 3]); }',
  isFinite: 'let s = 0; const V = [1.5, Infinity]; function a(i) { if (isFinite(V[i & 1])) s++; }',
  'Object.is of numbers': 'let s = 0; const V = [NaN, 1.5]; function a(i) { if (Object.is(V[i & 1], NaN)) s++; }',
  'Object.is of objects': 'let s = 0; const V = [{}, {}]; function a(i) { if (Object.is(V[i & 1], V[0])) s++; }',
  'text.concat': 'let s; function a(i) { s = "a".concat(i, "b", true); }',
  'Array.from(arguments)': 'let s = 0; function g() { return Array.from(arguments); } function a(i) { s = g(i, 1, 2).length; }',
  'optional call': 'let s = 0; const O = { f() { return 1; } }; function a(i) { s += O.f?.() + (O.g?.() ?? 1); }',
  // names that are inherited, and getters by key
  'inherited in': `class A { get p() { return 1; } m() {} } class B extends A {} const L = [new A(), new B(), new A(), new B()]; let s = 0; function a(i) { if ('p' in L[i & 3]) s++; }`,
  'inherited method in': `class A { m() {} } class B extends A {} const L = [new A(), new B(), {}, []]; let s = 0; function a(i) { if ('m' in L[i & 3]) s++; }`,
  'symbol in': `const T = Symbol.toStringTag; class A { get [T]() { return 'A'; } } class B extends A {} const L = [new A(), new B(), {}, []]; let s = 0; function a(i) { if (T in L[i & 3]) s++; }`,
  'getter of the prototype': `const T = Symbol.toStringTag; class A { get [T]() { return 'A'; } get p() { return 1; } } class B extends A { get [T]() { return 'B'; } } let s; function a(i) { const o = (i & 1 ? A : B).prototype; s = o[T]; s = o.p; }`,
  'getter by key': `const T = Symbol('t'), K = ['p', 'q', T, 'p']; class A { get p() { return 1; } get q() { return 2; } get [T]() { return 3; } } const o = new A(); let s = 0; function a(i) { s += o[K[i & 3]]; }`,
  // small library functions, and what they are called with
  'Object.create(null)': 'let s = 0; const K = ["a", "b"]; function a(i) { const o = Object.create(null); o[K[i & 1]] = i; if (o) s++; }',
  'Object.create(object)': 'let s = 0; const P = { x: 1 }; function a(i) { s += Object.create(P).x; }',
  // (objects that others inherit from are filled by number after that, as protobufjs does for each enumeration, now and then the same one)
  'Object.create(new object that is filled)': 'let s = 0; function a(i) { const up = { x: 1 }, o = Object.create(up); up[i & 7] = i; s += o[i & 7]; }',
  // (and by name, which the function asks for itself: whatever it knew when its code was made is no longer so when it is done)
  'Object.create(new object that gets a name)': 'let s = 0; function a(i) { const up = {}, o = Object.create(up); up.x = 1; s += o.x; }',
  'Object.create(object that is filled)': 'let s = 0; const up = { x: 1 }; function a(i) { const o = Object.create(up); if (i % 1000 === 999) up[i] = i; o.y = 1; s += o.x; }',
  'Object.create(others)': 'let s = 0; const P = Array.from({ length: 20 }, (_, x) => ({ x })); function a(i) { s += Object.create(P[i % 20]).x; }',
  reverse: 'let s = 0; function a(i) { const l = [i, 2, 3]; l.reverse(); s += l[0]; }',
  'reverse of nothing': 'let s = 0; function a(i) { const l = [1, 2].filter((x) => x > 5); l.reverse(); s += l.length; }',
  'property of any value': 'let s = 0; const V = [1, "a", { a: 1 }, [1], 1.5, true, { b: 1 }, { c: 2, d: 3 }]; function g(v) { return typeof v?.then === "function"; } function a(i) { if (g(V[i & 7])) s++; }',
  'instanceof of BigInts and symbols': 'let s = 0; class A {} const V = [5n, Symbol(), new A(), 1]; function a(i) { const v = V[i & 3]; if (v instanceof Map || v instanceof A) s++; }',
  'field of a class derived from Map': 'let s = 0; class Q extends Map { x = 1; y = 2; #z = 3; z() { return this.#z; } } function a(i) { const q = new Q(); s += q.x + q.y + q.z(); }',
  // (places that never had memory are for the interpreter: some in each hundred, and twice as many where empty ones take turns with these)
  'new Map of pairs': 'let s = 0; function a(i) { s += new Map([[i, 1], ["a", 2]]).size; }',
  'new Map of nothing': 'let s = 0; function a(i) { s += new Map(undefined).size + new Set(null).size; }',
  'new Set of a list': 'let s = 0; function a(i) { s += new Set([i, 1, "a", 1]).size; }',
  'typeof of what a callback shares': 'const V = [[1, "x", [2, null]], ["a", [3]], [undefined, 5]], K = [Date, RegExp]; let s = 0; function a(i) { const stack = [V[i % 3]]; while (stack.length > 0) { const v = stack.pop(); if (v === null || typeof v !== "object") continue; if (K.some((t) => v instanceof t)) continue; for (let k = 0; k < v.length; k++) stack.push(v[k]); s++; } }',
  'instanceof of many classes': 'let s = 0; class A {} class B extends A {} class C {} function F() {} const V = [A, B, C, F, Map, Array, Object], O = new B(); function is(v, c) { return v instanceof c; } function a(i) { if (is(O, V[i % 7])) s++; }',
  'for…of over a derived map': 'let s = 0; class Q extends Map {} const M = new Q([["a", 1], ["b", 2]]); function a(i) { for (const [k, v] of M) s += v; }',
  'for…of over a derived set': 'let s = 0; class Q extends Set {} const M = new Q([1, 2]); function a(i) { for (const v of M) s += v; }',
  // (nobody but the loop at the beginning does something here)
  ...Object.fromEntries(Object.entries({ object: 'O', 'new object': '({ x })', array: '[x]', 'bare object': 'B' }).map(([k, v]) => [`async function gives ${k}`,
    `const O = { x: 1 }, B = Object.create(null); async function g(x) { return ${v}; } async function h(x) { await 1; return ${v}; } (async () => { for (let i = 0; i < 30000; i++) await g(i); })(); (async () => { for (let i = 0; i < 30000; i++) await h(i); })(); function a() {}`])),
  'await of an object': 'const O = { x: 1 }; let s = 0; async function m() { for (let i = 0; i < 1000; i++) { const r = await O; s += r.x; } } (async () => { for (let i = 0; i < 30; i++) await m(); })(); function a() {}',
  'for…of as TypeScript writes it': 'let s = 0; const V = [1, 2]; function values(o) { const m = typeof Symbol === "function" && o[Symbol.iterator]; if (m) return m.call(o); } function a(i) { for (let f = values(V), g = f.next(); !g.done; g = f.next()) s += g.value; }',
  // small callbacks
  ...Object.fromEntries(Object.entries({ filter: '(p) => p.a.id === 3', map: '(p) => p.id', some: '(p) => p.id === 99', every: '(p) => p.id !== 99', find: '(p) => p.id === 99', findIndex: '(p) => p.id === 99', forEach: '(p) => { s += p.id; }',
    reduce: '(r, p) => r + p.id, 0', reduceRight: '(r, p) => r + p.id, 0' }).map(([m, f]) => [`small ${m}`, `const L = Array.from({ length: 20 }, (_, i) => ({ id: i, a: { id: i % 9 } })); let s = 0; function a(i) { L.${m}(${f}); }`])),
  // (compiled before there is anything that stands in for these)
  ...Object.fromEntries(['forEach', 'map', 'some'].map((m) => [`${m} with a function from outside`, `const L = [1, 2, 3]; let s = 0; const g = (x) => { s += x; }; function a(i) { L.${m}(g); }`])),
  'replace with a function': `const T = 'a<b>&c', M = { '<': '&lt;', '>': '&gt;' }, g = (c) => M[c] || c; let s = 0; function a(i) { s += T.replace(/[&<>]/g, g).length; }`,
  'replace of a text with a function': `const g = (c) => c + '!'; let s = 0; function a(i) { s += 'some-long-name'.replace('long', g).length; }`,
  'replaceAll with groups': `const g = (m, c) => c.toUpperCase(); let s = 0; function a(i) { s += 'some-long-name'.replaceAll(/-([a-z])/g, g).length; }`,
  // templates
  'names in with': `const o = { q: 1, f() { return 2; }, L: [1, 2] }, f = new Function('o', 'g', 'i', 'let x = 0; with (o) { x = q; x += f() + L.length; x += g(i); } return x;'), g = (x) => x & 1; let s = 0; function a(i) { s += f(o, g, i); }`,
  'names in with, seldom there': `const o = [{ q: 1 }, { r: 2 }, { q: 3, r: 1 }, {}], f = new Function('o', 'q', 'r', 'with (o) { return q + r; }'); let s = 0; function a(i) { s += f(o[i & 3], 5, 6); }`,
  'names in a callback in with': `const o = { L: [{ n: 1 }, { n: 2 }], t: 3 }, f = new Function('o', 'let sum = 0; with (o) { L.forEach(function (p) { sum += p.n + t; }); } return sum;'); let s = 0; function a(i) { s += f(o); }`,
  'lower case': `const H = ['Content-Type', 'x-by', 'ETag'], o = { 'content-type': 1, 'x-by': 2, etag: 3 }; let s = 0; function a(i) { s += o[H[i % 3].toLowerCase()]; }`,
  'empty texts': `const T = ['', 'a', 'bc']; let s = 0; function a(i) { let x = ''; x += T[i % 3]; x += ''; x = x + T[(i + 1) % 3]; s += x.length; }`,
  'reduce without a start': `const L = [1, 2, 3, 4, 5, 6, 7, 8]; let s = 0; function a(i) { s = L.reduce((x, y) => x + y) + L.reduceRight((x, y) => x + y); }`,
};
for (const [name, code] of Object.entries(OTHERS)) programs.set(name, code);

const found = [], names = [...programs.keys()].filter((n) => texts.every((t) => n.includes(t))), out = new Map();
let bad = 0;
const fail = (text) => { bad++; console.log(text); };
const one = (name) => new Promise((done) => {
  const rounds = LONGER[name] ?? ROUNDS;
  const p = spawn(bin, ['-e', `${programs.get(name)}\nfor (let i = 0; i < ${rounds}; i++) a(i);`], { env: { ...process.env, BODE_JIT: 'log' }, stdio: ['ignore', 'inherit', 'pipe'] });
  let log = '';
  p.stderr.setEncoding('utf8').on('data', (t) => { log += t; });
  p.on('close', (code) => {
    if (code !== 0 || !/^jit: code /m.test(log)) fail(`${name}: the program failed, or its JIT is off`);
    // (which built-in function was called is told by a number that means nothing)
    const places = [...log.matchAll(/^ {2}(\d+) (step|type|cold|range|shape|slow|root|hole) (.*) in .*#\d+ at \d+$/gm)].filter((m) => Number(m[1]) >= rounds / 10);
    if (/^jit: could not/m.test(log)) places.unshift(['', '', 'given', 'up']);
    // (what each of them makes and changes is its own, so that nothing may be thrown away for it again and again)
    if (Number(/^jit: .* (\d+) changes/m.exec(log)?.[1] ?? 0) >= CHANGES) places.unshift(['', '', 'outdates', 'all code']);
    out.set(name, [...new Set(places.map((m) => `${name}: ${m[2]} ${m[3].replace(/^Call of \d+$/, 'Call of a built-in').replace(/^Call to .*/, 'Call')}`))]);
    done();
  });
});
const queue = [...names];
await Promise.all(Array.from({ length: availableParallelism() }, async () => { for (let n; (n = queue.shift());) await one(n); }));
for (const n of names) found.push(...out.get(n));
if (list) { for (const f of found) console.log(f); process.exit(bad ? 1 : 0); }

const stays = new Set();
let reason = '';
for (const line of readFileSync(resolve(root, 'tests/exits/stays.txt'), 'utf8').split('\n')) {
  if (line === '') reason = ''; else if (line.startsWith('# ')) reason += line;
  else { if (!reason) fail(`no reason is given for: ${line}`); if (texts.every((t) => line.includes(t))) stays.add(line); }
}
for (const f of found) if (!stays.has(f)) fail(`new: ${f}`);
const now = new Set(found);
for (const f of stays) if (!now.has(f)) fail(`gone, to be taken out of tests/exits/stays.txt: ${f}`);
console.log(`${names.length} functions, ${found.length} leave machine code all the time, ${stays.size} of them known${bad ? `; ${bad} failures` : ''}`);
process.exit(bad ? 1 : 0);
