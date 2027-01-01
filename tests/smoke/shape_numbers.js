'use strict';
// The number of a shape that no object has any more goes to another one. Hot code that compared the old one, and what the engine remembered about it, must not take an object of the new one for it.
const assert = require('assert'), vm = require('vm');
require('v8').setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');
const names = Array.from({ length: 40 }, (_, i) => `p${i}`);
// functions that stay, hot for objects of shapes that come and go
const read = new Function('o', 'return o.x;'), write = new Function('o', 'v', 'o.x = v; return o.x;'), add = new Function('o', 'o.more = 1; return Object.keys(o).length;'), call = new Function('o', 'return o.f();'),
    make = new Function('a', 'b', 'return { first: a, x: b };'), index = new Function('o', 'k', 'return o[k];'), list = new Function('o', 'let s = ""; for (const k in o) s += k + o[k]; return s;'), drop = new Function('o', 'delete o.x; return o.x;');
let wrong = 0, seen = 0;
/** An object whose properties come in an order of its own, `x` among them, which says what is right. */
function one(n, proto) {
    const o = Object.create(proto), at = n % 7; o.kind = n;
    for (let i = 0; i < 7; i++) { if (i === at) o.x = `x${n}`; o[names[(n * 11 + i * (1 + n % 5)) % 40] + (n >> 4)] = `${n}.${i}`; }
    return o;
}
function check(o, n) {
    const want = `x${n}`; seen++;
    if (read(o) !== want || index(o, 'x') !== want || o.kind !== n) wrong++;
    if (!list(o).includes(`x${want}`) || call(o) !== want) wrong++;
    if (write(o, `${want}!`) !== `${want}!` || write(o, want) !== want || read(o) !== want) wrong++;
    const many = Object.keys(o).length; if (add(o) !== many + 1 || o.more !== 1 || read(o) !== want) wrong++;
    if (drop(o) !== undefined || 'x' in o || o.kind !== n) wrong++;
    const m = make(n, want); if (m.first !== n || m.x !== want || read(m) !== want) wrong++;
}
for (let round = 0; round < 8; round++) {
    const keep = [];
    for (let n = 0; n < 400; n++) { const proto = { f() { return this.x; } }, k = round * 1000 + n, o = one(k, proto); check(o, k); if (n % 50 === 0) keep.push([one(k + 1, proto), k + 1]); }
    // contexts that end take their shapes with them, which is when the numbers are looked through
    for (let i = 0; i < 90; i++) { const c = vm.createContext({ i }); if (vm.runInContext('class A { constructor(x) { this.x = x; this.f = () => this.x; } } let s = 0; for (let j = 0; j < 60; j++) s += new A(j).f(); s + i', c) !== 1770 + i) wrong++; }
    gc();
    for (const [o, n] of keep) check(o, n);
}
assert.deepStrictEqual([seen, wrong], [3264, 0]);
