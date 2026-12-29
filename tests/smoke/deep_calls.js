// Recursion through built-in functions ends in a RangeError, further down than in Node 26 but not without measure: what the levels keep on the
// native stack is looked through by every collection. And `join` of nested lists makes a text for each of them, which must not all stay until it is done.
'use strict';
const told = [0];
let n = 0;
// the least is what Node 26 reaches with its usual stack
const ways = {
  map: [3300, function f() { n++; [1].map(f); }], json: [160, function f() { n++; JSON.stringify({ toJSON: f }); }], getter: [2200, function f() { n++; ({ get a() { return f(); } }).a; }],
  proxy: [2700, function f() { n++; new Proxy({}, { get: f }).x; }], text: [4300, function f() { n++; `${{ toString: f }}`; }], sort: [2300, function f() { n++; [1, 2].sort(f); }],
  replace: [760, function f() { n++; 'a'.replace(/a/, f); }], reflect: [8300, function f() { n++; Reflect.apply(f, null, []); }], helper: [1900, function f() { n++; new Map([[1, 2]].values().map(f)); }],
  // a setter that is called for the list it changes
  setter: [740, () => { Object.defineProperty(Array.prototype, 1, { set(v) { n++; told.push(v); }, configurable: true }); try { told.push(1); } finally { delete Array.prototype[1]; } }],
};
let bad = 0;
const say = (what) => { bad++; console.log(what); };
for (const [name, [least, f]] of Object.entries(ways)) {
  n = 0;
  try { f(); say(`${name} does not end`); } catch (e) { if (e.name !== 'RangeError') say(`${name}: ${e}`); }
  if (n < least || n > 20000) say(`${name}: ${n} levels`);
}
// what lies far up on the stack lives, however often collections come below
const deep = (k, o) => { const own = { k, up: o }; [0].forEach(() => { if (k > 0) deep(k - 1, own); else for (let i = 0; i < 3e5; i++) told[2] = { i }; }); if (own.k !== k || own.up !== o) say(`level ${k} lost its object`); };
deep(1500, null);

// join: elements of every kind, and what its texts take
const j = (a, x) => { try { return a.join(x); } catch (e) { return e.name; } }, same = (what, a, b) => { if (a !== b) say(`${what}: ${a}`); };
same('numbers', j([0, -0, 1, -1, 10, -7, 2.5, -2.5, NaN, Infinity, -Infinity, 999999999, 1e9, 2 ** 31, -(2 ** 31), 2 ** 53, 1e21, 1e-7, 5e-324, 5n]), '0,0,1,-1,10,-7,2.5,-2.5,NaN,Infinity,-Infinity,999999999,1000000000,2147483648,-2147483648,9007199254740992,1e+21,1e-7,5e-324,5');
same('others', j([null, undefined, , 'x', [], [1, [2, [3]]], {}, true], '-'), '---x--1,2,3-[object Object]-true');
same('one', j([7]) + j([[8]]) + j([null]) + j([-0]), '780');
same('symbol', j([1, Symbol('s')]), 'TypeError');
const shrinks = [1, { toString() { shrinks.length = 1; return 'two'; } }, 3, 4], own = [1, [2, 3]]; own[1].push(own);
same('shrinks', j(shrinks), '1,two,,');
same('part of itself', j(own), '1,2,3,');
const was = Number.prototype.toString; Number.prototype.toString = () => 'mine'; same('own toString', j([1, 2.5]), '1,2.5'); Number.prototype.toString = was;
let list = Array.from({ length: 40 }, (_, i) => i);
for (let i = 0; i < 3; i++) list = Array.from({ length: 50 }, () => list);
for (let i = 0; i < 4; i++) same('length', String(list).length, 13749999);
const most = process.resourceUsage().maxRSS / 1024;
if (most > 420) say(`${Math.round(most)} MB`);
if (bad === 0) console.log('ok');
process.exitCode = bad > 0 ? 1 : 0;
