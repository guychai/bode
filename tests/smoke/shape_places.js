// Flags: --expose-gc
'use strict';
// The table of where properties are grows when many kinds of objects are asked for many names. What it holds about kinds that are gone has to go from all of it: their numbers are given out again.
const vm = require('vm');
const names = ['alpha', 'beta', 'gamma', 'delta', 'kappa', 'sigma', 'omega', 'theta'];
const read = new Function('o', 'k', 'return o[k];'), write = new Function('o', 'k', 'v', 'o[k] = v;'), own = new Function('o', 'return o.alpha + o.beta + o.gamma + o.delta;');
let seen = 0, wrong = 0;
/** An object with all names, in an order that `n` gives, and with a prototype of its own, so that no other one is of its kind. */
function one(n) {
    const o = Object.create({ n }), from = n % 8, step = [1, 3, 5, 7][(n >> 3) % 4];
    for (let i = 0; i < 8; i++) { const at = (from + i * step) % 8; o[names[at]] = n * 8 + at; }
    return o;
}
function ask(o, n) {
    for (let i = 0; i < 8; i++) { seen++; if (read(o, names[i]) !== n * 8 + i) wrong++; }
    if (own(o) !== n * 32 + 6 || o.n !== n) wrong++;
    for (let i = 0; i < 8; i++) { write(o, names[i], i - n); if (o[names[i]] !== i - n || Object.values(o).indexOf(i - n) !== Object.keys(o).indexOf(names[i])) wrong++; write(o, names[i], n * 8 + i); }
}
for (let round = 0; round < 5; round++) {
    const all = [];
    for (let i = 0; i < 1500; i++) { const n = round * 1501 + i; all.push(one(n)); ask(all[i], n); }
    for (let i = 0; i < 1500; i += 3) ask(all[i], round * 1501 + i);
    // contexts that end are what makes the engine look for numbers that nobody uses
    for (let i = 0; i < 260; i++) if (vm.runInContext('({ i }).i', vm.createContext({ i })) !== i) wrong++;
    all.length = 0;
    gc();
}
console.log(seen, wrong);
