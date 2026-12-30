// Flags: --stack-size=3900
'use strict';
const a = require('./build/binding.node');
console.log(a.look(), a.wrong());
const DEPTH = 1100;
let r = a.deep(0, function f(n) { return n === DEPTH ? 'end' : a.deep(n + 1, f); }), n = 0;
while (Array.isArray(r) && r[0] === n) { n++; r = r[1]; }
console.log(n, r, a.look());
