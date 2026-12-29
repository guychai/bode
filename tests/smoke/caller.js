// f.caller and f.arguments of sloppy functions while they run, and the one accessor that refuses for all others.
'use strict';
const assert = require('assert');
const sloppy = (text) => new Function(`return ${text}`)();
const seen = sloppy('function seen() { return seen.caller; }');
const outer = sloppy('function outer(f) { return f(); }');
assert.strictEqual(outer(seen), outer);
assert.strictEqual(seen(), null); // called by strict code
assert.strictEqual([1].map(seen)[0], null); // by native code
assert.strictEqual(seen.caller, null); // not running
assert.strictEqual(seen.arguments, null);

const given = sloppy('function given(a, b) { return given.arguments; }');
assert.strictEqual(JSON.stringify(given(1, 2, 3)), '{"0":1,"1":2,"2":3}');
assert.strictEqual(given().callee, given);
assert.strictEqual(Object.prototype.toString.call(given()), '[object Arguments]');
// the innermost call counts, and code of eval stands for the function around it
const again = sloppy('function again(n) { return n > 0 ? again(n - 1) : [again.caller === again, again.arguments[0]]; }');
assert.deepStrictEqual(again(3), [true, 0]);
const evals = sloppy('function evals(f) { return eval("f()"); }');
assert.strictEqual(evals(seen), evals);
// often enough for machine code
let hits = 0;
for (let i = 0; i < 30000; i++) if (outer(seen) === outer) hits++;
assert.strictEqual(hits, 30000);
for (const f of [() => {}, function () {}, class {}, { m() {} }.m, async function () {}, function* () {}]) for (const key of ['caller', 'arguments']) assert.throws(() => f[key], TypeError);
// arguments beyond the parameters, also in a function whose variables lie where they would be
const more = sloppy('function more(a) { let b = 5, c = 6; return JSON.stringify(more.arguments) + b + c; }');
assert.strictEqual(more(1, 2, 3), '{"0":1,"1":2,"2":3}56');
