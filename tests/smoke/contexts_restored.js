'use strict';
// AsyncLocalStorage.run() puts back what was there before, and leaves what others entered meanwhile.
const assert = require('assert');
const { AsyncLocalStorage, AsyncResource } = require('async_hooks');
const a = new AsyncLocalStorage(), b = new AsyncLocalStorage(), d = new AsyncLocalStorage({ defaultValue: 'default' });
const all = () => [a.getStore(), b.getStore(), d.getStore()];
const twice = (f) => { for (let i = 0; i < 200; i++) f(i); };

twice(() => {
  assert.deepStrictEqual(all(), [undefined, undefined, 'default']);
  assert.deepStrictEqual(a.run(1, all), [1, undefined, 'default']);
  assert.deepStrictEqual(all(), [undefined, undefined, 'default']);
  assert.deepStrictEqual(d.run(undefined, all), [undefined, undefined, undefined]);
  assert.strictEqual(d.getStore(), 'default');
  assert.deepStrictEqual(a.run(1, () => [b.run(2, () => a.run(3, all)), all()]), [[3, 2, 'default'], [1, undefined, 'default']]);
  assert.throws(() => a.run(1, () => { throw new Error('out'); }), { message: 'out' });
  assert.deepStrictEqual(all(), [undefined, undefined, 'default']);
});
// another storage that was entered inside stays, and the own one is as before
b.run('outer', () => {
  a.run(1, () => { b.enterWith('inner'); assert.deepStrictEqual(all(), [1, 'inner', 'default']); });
  assert.deepStrictEqual(all(), [undefined, 'inner', 'default']);
  a.run(1, () => { a.enterWith(5); });
  assert.deepStrictEqual(all(), [undefined, 'inner', 'default']);
  a.run(1, () => { a.disable(); assert.strictEqual(a.getStore(), undefined); });
  assert.strictEqual(b.getStore(), 'inner');
  a.enterWith('own');
  a.run(1, () => { a.disable(); assert.strictEqual(a.getStore(), undefined); });
  assert.deepStrictEqual(all(), ['own', 'inner', 'default']);
  a.exit(() => assert.strictEqual(a.getStore(), undefined));
  assert.strictEqual(a.getStore(), 'own');
});
a.disable();
// one that was disabled inside of another stays so
twice(() => {
  a.run(1, () => {
    b.run(2, () => { a.disable(); assert.deepStrictEqual(all(), [undefined, 2, 'default']); });
    assert.deepStrictEqual(all(), [undefined, undefined, 'default']);
  });
  assert.deepStrictEqual(all(), [undefined, undefined, 'default']);
});
// functions bound to a context: `this`, the arguments, and a method of the resource that somebody replaced
const kept = a.run('kept', () => AsyncLocalStorage.snapshot());
twice((i) => assert.deepStrictEqual(kept((...rest) => [a.getStore(), ...rest], i, 2, 3), ['kept', i, 2, 3]));
const bound = a.run('bound', () => AsyncResource.bind(function (...rest) { return [this, a.getStore(), rest.length]; }));
twice((i) => assert.deepStrictEqual(bound.apply('self', Array(i % 7).fill(0)).slice(1), ['bound', i % 7]));
assert.strictEqual(String(bound.call('self')[0]), 'self');
class Mine extends AsyncResource { runInAsyncScope(fn, self, ...args) { return ['mine', args.length, super.runInAsyncScope(fn, self, ...args)]; } }
assert.deepStrictEqual(new Mine('MINE').bind((x) => x)(4, 5), ['mine', 2, 4]);

(async () => {
  const seen = await Promise.all([1, 2, 3].map((n) => a.run(n, async () => {
    await null;
    const first = a.getStore();
    b.enterWith(n * 10);
    await new Promise((done) => setTimeout(done, n));
    return [first, a.getStore(), b.getStore()];
  })));
  assert.deepStrictEqual(seen, [[1, 1, 10], [2, 2, 20], [3, 3, 30]]);
  assert.strictEqual(a.getStore(), undefined);
  console.log('ok');
})();
