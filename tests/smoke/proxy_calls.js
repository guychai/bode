// Calls of proxies, with and without a trap `apply`, often enough for machine code to do them; and what may change meanwhile.
'use strict';
const assert = require('node:assert'), vm = require('node:vm');
const N = 900, many = (f, n = N) => { for (let i = 0; i < n; i++) f(i); }, same = assert.deepStrictEqual;
const f = function (...a) { return [this, a]; }, sum = (a, b = 1) => a + b, o = { n: 1 };

// what the trap gets, and what it gives
{
  const seen = [], handler = { apply(...a) { seen.push(this, a); return a[2].length; } }, p = new Proxy(f, handler), call = (...a) => p(...a);
  many((i) => {
    seen.length = 0;
    assert.strictEqual(p(), 0); assert.strictEqual(p(i), 1); assert.strictEqual(p(i, 'a', null, undefined, 1.5, o), 6);
    o.p = p; assert.strictEqual(o.p(i, -0), 2); assert.strictEqual(p.call(o, i), 1); assert.strictEqual(p.apply(o, [i, 1]), 2); assert.strictEqual(Reflect.apply(p, o, []), 0); assert.strictEqual(p.bind(o, 1)(2), 2); assert.strictEqual(call(1, 2, 3), 3);
    for (let k = 0; k < seen.length; k += 2) assert.strictEqual(seen[k], handler);
    same(seen.filter((_, k) => k % 2).map(([t, self, l]) => [t === f, self === o, l]), [[true, false, []], [true, false, [i]], [true, false, [i, 'a', null, undefined, 1.5, o]], [true, true, [i, -0]], [true, true, [i]], [true, true, [i, 1]], [true, true, []], [true, true, [1, 2]], [true, false, [1, 2, 3]]]);
  }, 300);
}
// the list is a new array each time
{
  const kept = [], p = new Proxy(sum, { apply: (t, self, l) => { kept.push(l); l.push('more'); return t(l[0], l[1]); } });
  many((i) => assert.strictEqual(p(i, 2), i + 2));
  assert.strictEqual(new Set(kept).size, N); same(kept[5], [5, 2, 'more']);
}
// the usual ways to go on
for (const apply of [(t, self, l) => Reflect.apply(t, self, l), (t, self, l) => t.apply(self, l), (t, self, l) => t.call(self, ...l), function (t, self, l) { return Reflect.apply(...arguments); }, Reflect.apply, undefined, null]) {
  const p = new Proxy(f, { apply }), q = new Proxy(p, {}), h = { p, q }, r = new Proxy(q, { apply: (t, self, l) => Reflect.apply(t, self, l) });
  many((i) => { same(h.p(i, 2), [h, [i, 2]]); same(h.q(i), [h, [i]]); same(q.call(5, i), [5, [i]]); same(r(), [undefined, []]); });
}
// one place, many functions
{
  const all = [new Proxy(sum, {}), sum, new Proxy(sum, { apply: (t, _, l) => t(...l) }), sum.bind(null), new Proxy(new Proxy(sum, {}), {}), new Proxy(sum.bind(null), { apply: (t, _, l) => t(...l) }), new Proxy(Math.max, {}), new Proxy((a, b) => a, { get: () => assert.fail(), apply: (t, _, [a, b]) => a + b - 1 + 1 })];
  many((i) => assert.strictEqual(all[i % all.length](i, 2), i % all.length === 6 ? Math.max(i, 2) : i + 2), 6000);
}
// a handler that changes, one with a getter, a class and a prototype
{
  const h = { apply: () => 'first' }, p = new Proxy(sum, h), call = (a) => p(a);
  many(() => assert.strictEqual(call(1), 'first'));
  h.apply = () => 'second'; assert.strictEqual(call(1), 'second');
  delete h.apply; assert.strictEqual(call(1), 2);
  Object.setPrototypeOf(h, { apply: () => 'up' }); assert.strictEqual(call(1), 'up');
  Object.getPrototypeOf(h).apply = null; assert.strictEqual(call(1), 2);
  let asked = 0; Object.defineProperty(h, 'apply', { get() { asked++; return () => 'got'; }, configurable: true }); many(() => assert.strictEqual(call(1), 'got')); assert.strictEqual(asked, N);
  Object.defineProperty(h, 'apply', { value: 5 }); assert.throws(() => call(1), TypeError);
  class H { count = 0; apply(t, self, l) { this.count++; return t(...l); } }
  const own = new H(), q = new Proxy(sum, own); many((i) => assert.strictEqual(q(i), i + 1)); assert.strictEqual(own.count, N);
  const twice = new Proxy(sum, new Proxy({}, { get: (t, k) => k === 'apply' ? () => 'by a proxy' : undefined })); many(() => assert.strictEqual(twice(), 'by a proxy'));
}
// what is no function, and a proxy that is revoked
{
  const call = (g) => g(1), { proxy, revoke } = Proxy.revocable(sum, { apply: (t, _, l) => t(...l) });
  many(() => assert.strictEqual(call(proxy), 2));
  revoke(); assert.throws(() => call(proxy), { name: 'TypeError', message: "Cannot perform 'apply' on a proxy that has been revoked" });
  assert.throws(() => call(new Proxy({}, { apply() {} })), TypeError);
  assert.throws(() => call(new Proxy(class {}, {})), TypeError);
}
// what stands for something that cannot be called cannot be called either, also with the same handler; a trap that is no function
{
  const h = { apply: () => 1 }, none = {}, can = [new Proxy(() => 2, h), new Proxy(() => 2, none)], not = [new Proxy({}, h), new Proxy({}, none), new Proxy(can[0], h), new Proxy(new Proxy([], h), h)]; let n = 0;
  const call = (f) => f(), method = (o) => o.f();
  many((i) => {
    n += call(can[i & 1]) + method({ f: can[i & 1] });
    if (i % 5 !== 4) return;
    const k = i % 4, p = not[k];
    if (k === 2) { assert.strictEqual(call(p), 1); return; }
    assert.throws(() => call(p), { name: 'TypeError', message: 'f is not a function' });
    assert.throws(() => method({ f: p }), { name: 'TypeError', message: 'o.f is not a function' });
  });
  assert.strictEqual(n, 3 * N);
  const wrong = new Proxy(function () {}, { apply: 5, construct: {} });
  assert.throws(() => wrong(), { message: 'wrong is not a function' });
  assert.throws(() => new wrong(), { message: 'wrong is not a function' });
  assert.throws(() => Reflect.apply(wrong, 1, []), { message: 'Reflect.apply is not a function' });
  assert.throws(() => [1].map(wrong), { message: 'number 5 is not a function' });
}
// errors go through, and what a trace says
{
  const fails = new Proxy((i) => { if (i % 7 === 3) throw new RangeError('no ' + i); return i; }, { apply(t, _, l) { return t(l[0]); } }); let e;
  many((i) => { try { assert.strictEqual(fails(i), i); } catch (x) { e = x; assert.strictEqual(i % 7, 3); assert.strictEqual(x.message, 'no ' + i); } });
  assert.strictEqual(e.stack.split('\n')[2].trim().split(' ')[1], 'Object.apply');
}
// a loose function gets the global object; the list for a trap is an array of the caller's realm
{
  const loose = new Proxy(Function('return this'), {}), there = vm.runInNewContext('new Proxy(function () { return this; }, { apply(t, self, l) { return l; } })'); let n = 0;
  many(() => { assert.strictEqual(loose(), globalThis); if (there() instanceof Array) n++; });
  assert.strictEqual(n, N);
}
// asynchronous functions and generators behind proxies
{
  // what is behind a proxy that has been revoked is null in messages
  const { proxy, revoke } = Proxy.revocable({}, {}), text = (f) => { try { f(); } catch (e) { return e.message; } };
  revoke();
  for (const p of [proxy, new Proxy(proxy, {})]) {
    assert.strictEqual(text(() => Reflect.apply(Function.prototype.apply, p, [])), 'Function.prototype.apply was called on null, which is an object and not a function');
    assert.strictEqual(text(() => Map.prototype.get.call(p)), 'Method Map.prototype.get called on incompatible receiver null');
  }
}
{
  const p = new Proxy(async (x) => x + 1, {}), g = new Proxy(function* (n) { yield n; yield* [1]; }, { apply: (t, _, l) => t(...l) });
  many((i) => same([...g(i)], [i, 1]));
  (async () => { let n = 0; for (let i = 0; i < 300; i++) n += await p(i); assert.strictEqual(n, 45150); console.log('ok'); })();
}
