// Flags: --stack-size=6500
'use strict';
const a = require('./build/binding.node');
console.log(a.look(), a.wrong());
const DEPTH = 1100;
let r = a.deep(0, function f(n) { return n === DEPTH ? 'end' : a.deep(n + 1, f); }), n = 0;
while (Array.isArray(r) && r[0] === n) { n++; r = r[1]; }
console.log(n, r, a.look());
console.log(a.row(8, undefined, null, true, false, 'text', { a: 1 }, 2n), a.row(3, null, null));
