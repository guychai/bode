'use strict';
// The table of where properties are grows when many kinds of objects are asked for many names. What it holds about kinds that are gone has to go from all of it: their numbers are given out again.
// (Nothing here calls `gc()` or gives objects prototypes of their own, since both empty the whole table.)
const assert = require('assert'), vm = require('vm');
const names = ['alpha', 'beta', 'gamma', 'delta', 'kappa', 'sigma', 'omega', 'theta'];
const read = new Function('o', 'k', 'return o[k];'), write = new Function('o', 'k', 'v', 'o[k] = v;');
let seen = 0, wrong = 0;
/** An object with all names in an order of its own, the one with number `n` of the 40320 that there are. */
function one(n) {
    const o = {}, left = names.slice();
    for (let i = 8, r = n; i > 0; i--) { const k = left.splice(r % i, 1)[0]; r = Math.floor(r / i); o[k] = n * 8 + names.indexOf(k); }
    return o;
}
function ask(o, n) {
    for (let i = 0; i < 8; i++) { seen++; if (read(o, names[i]) !== n * 8 + i) wrong++; }
    for (let i = 0; i < 8; i++) { write(o, names[i], i - n); if (Object.values(o)[Object.keys(o).indexOf(names[i])] !== i - n) wrong++; write(o, names[i], n * 8 + i); }
}
for (let round = 0; round < 6; round++) {
    for (let i = 0; i < 1500; i++) { const n = (round * 1500 + i) * 4 + round % 4; ask(one(n), n); }
    // contexts that end are what makes the engine look for numbers that nobody uses
    for (let i = 0; i < 600; i++) if (vm.runInContext('({ i }).i', vm.createContext({ i })) !== i) wrong++;
}
assert.deepStrictEqual([seen, wrong], [72000, 0]);
