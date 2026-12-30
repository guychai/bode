// Native functions called out of hot machine code: what they return and throw, `new`, calls of JavaScript inside them, depth, stacks, other realms, and collections meanwhile.
'use strict';
const assert = require('assert');
const vm = require('vm');
const ROUNDS = 3000;
const hot = (f, n = ROUNDS) => { let r; for (let i = 0; i < n; i++) r = f(i); return r; };

// arguments: fewer, as many, more, and none
const o = { a: 1 };
hot((i) => { assert.strictEqual(Object.isExtensible(o), true); assert.strictEqual(Object.isExtensible(), false); assert.strictEqual(Object.is(i, i, 1, 2), true); assert.strictEqual(Object.is(), true); });
assert.ok(Math.abs(hot((i) => Math.hypot(3, 4, i - i)) - 5) < 1e-12);

// the native changes from one call to the next, also to functions that are none
const several = [Object.isExtensible, Object.isFrozen, (x) => x === o && 'mine', Array.isArray, Object.isSealed, Object, class { static m() {} }.m, Reflect.isExtensible];
const pick = (i) => several[i & 7](o);
for (let i = 0; i < ROUNDS; i++) assert.strictEqual(pick(i), [true, false, 'mine', false, false, o, undefined, true][i & 7]);
assert.throws(() => hot((i) => (i < 2900 ? Object.isExtensible : 5)(o)), TypeError);

// thrown by the native, and caught in the same function, in one around it, and not in machine code
const thrown = (i) => { try { return Symbol.prototype.toString.call(i); } catch (e) { return e instanceof TypeError ? 'type' : e; } finally { o.a = i; } };
assert.strictEqual(hot(thrown), 'type');
const inner = (i) => Reflect.isExtensible(i % 3 ? o : i), outer = (i) => { try { return inner(i); } catch (e) { return e.name; } };
for (let i = 0; i < ROUNDS; i++) assert.strictEqual(outer(i), i % 3 ? true : 'TypeError');

// what the stack of such an error says
function names(i) { return new Date(i, NaN).toISOString(); }
function around(i) { try { return names(i); } catch (e) { return e.stack; } }
for (const n of [1, ROUNDS]) {
  const lines = hot(around, n).split('\n');
  assert.match(lines[0], /^RangeError: /);
  assert.match(lines[1], /at Date\.toISOString \(<anonymous>\)/);
  assert.match(lines[2], /at names \(.*native_calls\.js:\d+:\d+\)/);
  assert.match(lines[3], /at around /);
}

// `new` of constructors that are native, and what is no constructor
class Mine extends WeakMap { constructor() { super(); this.x = 1; } }
hot((i) => {
  const w = new WeakSet(), m = new Mine(), d = new Date(i), e = new RangeError('r' + i);
  assert.ok(w instanceof WeakSet && m instanceof Mine && m instanceof WeakMap && m.x === 1);
  assert.strictEqual(d.getTime(), i);
  assert.strictEqual(e.message, 'r' + i);
});
const makers = [WeakSet, Date, function F() { this.y = 2; }, class { constructor() { return o; } }];
for (let i = 0; i < ROUNDS; i++) { const x = new makers[i & 3](null); assert.ok((i & 3) === 3 ? x === o : x instanceof makers[i & 3]); }
assert.throws(() => hot((i) => new (i < 2900 ? WeakSet : Object.is)()), TypeError);

// natives that call JavaScript, which calls natives, which throw or not
const nested = (i) => 'a-b'.replace(/[ab]/g, (c) => String(Object.isExtensible(o)) + Reflect.apply((x) => Object.is(x, c), null, [c]) + (i > 2990 && c === 'b' ? Reflect.isExtensible(1) : ''));
for (let i = 0; i < ROUNDS; i++) { let r; try { r = nested(i); } catch (e) { r = e.name; } assert.strictEqual(r, i > 2990 ? 'TypeError' : 'truetrue-truetrue'); }

// generators and async functions go on in the middle of it
function* gen(n) { for (let i = 0; i < n; i++) yield Object.is(yield Object.isExtensible(o), i); }
let count = 0; { const g = gen(ROUNDS); let r = g.next(); for (let i = 0; !r.done; r = g.next(i >> 1), i++) if (r.value) count++; }
assert.ok(count >= ROUNDS);

// as deep as it goes, over and over: the limit is told by an error, and all goes on after it
let depth = 0;
const deep = () => { depth++; return Reflect.apply(deep, null, []); };
for (let i = 0; i < 5; i++) { depth = 0; assert.throws(deep, RangeError); assert.ok(depth > 500); assert.strictEqual(Object.isExtensible(o), true); }

// functions of another context keep to their own prototypes
const other = vm.createContext({}), far = vm.runInContext('({ gopd: Object.getOwnPropertyDescriptor, proto: Object.prototype, boom: Reflect.isExtensible, TypeError, W: WeakSet })', other);
hot((i) => {
  assert.strictEqual(Object.getPrototypeOf(far.gopd(o, 'a')), far.proto);
  assert.strictEqual(Object.getPrototypeOf(Object.getOwnPropertyDescriptor(o, 'a')), Object.prototype);
  if (i % 50 === 0) assert.throws(() => far.boom(1), far.TypeError);
  assert.ok(new far.W() instanceof far.W);
}, 1000);

// much garbage from natives, so that collections come right after them
const kept = [];
hot((i) => { const s = Object.getOwnPropertyNames({ ['k' + (i & 63)]: i, b: 2 }); if (i % 100 === 0) kept.push(s); return s.length; }, 20000);
assert.strictEqual(kept.map((s) => s.join('')).filter((s, i) => s === `k${(i * 100) & 63}b`).length, 200);

(async () => {
  let n = 0;
  for (let i = 0; i < 1000; i++) { await null; if (Object.isExtensible(o) && await Object.is(i, i)) n++; }
  assert.strictEqual(n, 1000);
  // a worker that does nothing but call natives can be ended
  const { Worker } = require('worker_threads');
  const w = new Worker('const o = {}; require("worker_threads").parentPort.postMessage(1); for (;;) Object.isExtensible(o);', { eval: true });
  await new Promise((r) => w.once('message', r));
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(await w.terminate(), 1);
  assert.throws(() => vm.runInNewContext('const o = {}; for (;;) Object.isExtensible(o)', {}, { timeout: 50 }), { code: 'ERR_SCRIPT_EXECUTION_TIMEOUT' });
  console.log('ok');
})();
