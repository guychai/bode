// Hot code in several contexts at a time: what built-in functions give there is of the realm they are from, what a program changes there counts there alone, and
// jobs of promises run in the same order, whichever realm their functions are from.
'use strict';
const assert = require('node:assert'), vm = require('node:vm');
const N = 400;
const source = `({
  Array, Promise, Object, RegExp, TypeError, Function,
  arrays(list) { return [list.map((x) => x + 1), list.filter((x) => x > 1), Array.from(list, (x) => x * 2), list.toSorted((a, b) => b - a), new Array(3), [...list]]; },
  counts(list) { let n = 0; list.forEach((x) => { n += x; }); return n + list.reduce((a, b) => a + b, 0) + list.find((x) => x > 1) + list.findIndex((x) => x > 1) + list.some((x) => x > 2) + list.sort((a, b) => a - b)[0]; },
  found(text) { return [/(?<first>[a-z])(\\d)?/.exec(text), text.match(/[a-z]\\d/g), text.split(','), text.split(/,/), text.match(/z/), [...text.matchAll(/([a-z])/g)][0]]; },
  shown(text) { const m = /([a-z])(\\d)/.exec(text); return m[0] + m.index + m.input.length + RegExp.$1 + /\\d/.test(text) + text.replace(/\\d/g, '#') + text.search(/2/); },
  promises() { const p = new Promise((yes) => yes(1)), q = Promise.resolve(2); return [p, q, p.then((x) => x), p.finally(() => {}), Promise.all([p, q, 3]), (async () => { await q; return await p; })()]; },
  each(map) { let n = 0; map.forEach((v, k) => { n += v + k; }); return n; },
  own: { map: () => new Map([[1, 2], [3, 4]]), set: () => new Set([5, 6]) },
  through(f, ...rest) { return f.call(...rest); },
})`;
const here = vm.runInThisContext(source), realms = [here, ...[1, 2, 3].map(() => vm.runInContext(source, vm.createContext({}))), vm.runInNewContext(source)];
const of = (r, kind) => (v) => Object.getPrototypeOf(v) === r[kind].prototype;

// ---- by turns, so that each time another realm was at work before
for (let i = 0; i < N; i++) {
  for (const r of realms) {
    const list = r.through(r.Array.of, r.Array, 3, 1, 2);
    assert.ok(r.arrays(list).every(of(r, 'Array')));
    assert.strictEqual(r.counts(list), 6 + 6 + 3 + 0 + 1 + 1);
    const found = r.found('a1,b2');
    assert.ok(found.every((v) => v === null || of(r, 'Array')(v)));
    assert.strictEqual(JSON.stringify(found), '[["a1","a","1"],["a1","b2"],["a1","b2"],["a1","b2"],null,["a","a"]]');
    assert.strictEqual(found[0].groups.first, 'a');
    assert.strictEqual(r.shown('a1,b2'), 'a105atruea#,b#4');
    assert.ok(r.promises().every(of(r, 'Promise')));
    assert.strictEqual(r.each(r.own.map()) + r.each(r.own.set()), 10 + 22);
  }
}
// ---- functions of one realm for things of another, from code that is hot with its own
for (const f of [(r, x, list) => r.through(x.Array.prototype.map, list, (v) => v), (r, x, list) => r.through(x.Array.prototype.slice, list), (r, x, list) => r.through(x.Array.from, x.Array, list, (v) => v)]) {
  for (let i = 0; i < N; i++) for (const [r, x] of [[here, here], [here, realms[1]], [realms[1], here], [realms[2], realms[1]], [realms[1], realms[1]]]) assert.ok(of(x, 'Array')(f(r, x, r.through(r.Array.of, r.Array, 1, 2))), `${i}`);
}
for (let i = 0; i < N; i++) {
  for (const [r, x] of [[here, realms[1]], [realms[2], realms[1]], [realms[1], here]]) {
    assert.ok(of(x, 'Promise')(r.through(x.Promise.resolve, x.Promise, 1)));
    assert.ok(of(r, 'Promise')(r.through(x.Promise.prototype.then, r.Promise.resolve(1), (v) => v)));
    assert.ok(of(x, 'Array')(r.through(x.RegExp.prototype.exec, new r.RegExp('a'), 'a')));
    assert.throws(() => r.through(x.Array.prototype.map, [1], 1), x.TypeError);
    assert.throws(() => r.arrays({ map: 1 }), r.TypeError);
  }
}
// ---- a change in one realm
{
  const [, , one, other] = realms, log = [];
  const { exec } = one.RegExp.prototype, { then } = one.Promise.prototype, { forEach } = one.Array.prototype;
  for (let i = 0; i < N; i++) {
    if (i === 100) one.RegExp.prototype.exec = function (s) { log.push('exec'); return exec.call(this, s); };
    if (i === 200) one.Array.prototype.forEach = function (f) { log.push('forEach'); return forEach.call(this, f); };
    if (i === 300) one.Array.prototype[1] = 7;
    for (const r of [one, other, here]) {
      const at = log.length;
      r.shown('a1,b2'); r.counts([1]);
      const seen = log.length - at, list = r.Array(3);
      assert.strictEqual(seen > 0, r === one && i >= 100, `${i}`);
      assert.strictEqual(list[1], r === one && i >= 300 ? 7 : undefined);
    }
  }
  delete one.Array.prototype[1];
  one.Promise.prototype.then = function (a, b) { log.push('then'); return then.call(this, a, b); };
  const at = log.length;
  for (let i = 0; i < 50; i++) { other.promises(); here.promises(); }
  assert.strictEqual(log.length, at);
  one.promises();
  assert.ok(log.length > at);
  one.Promise.prototype.then = then;
}
// ---- the order of jobs
const steps = `(async (log, name, n, wait) => {
  for (let i = 0; i < n; i++) {
    log.push(name + i); await wait; await null;
    if (i % 3 === 0) await { then: (yes) => yes(i) };
    if (i % 5 === 0) await Promise.resolve(i).then((x) => { log.push(name + 't'); return Promise.resolve(x); }).finally(() => i % 2 ? undefined : wait);
    if (i % 7 === 0) await Promise.all([1, wait, Promise.reject(i).catch((e) => log.push(name + 'c' + e))]);
    if (i % 11 === 0) queueMicrotask(() => log.push(name + 'q'));
  }
  return name;
})`;
(async () => {
  const run = async (makers) => {
    const log = [];
    log.push((await Promise.all(makers.map((r, i) => r(log, 'abc'[i], 60, makers[(i + 1) % 3].promise)))).join(''));
    return log.join();
  };
  const make = (r) => { const f = r === null ? vm.runInThisContext(steps) : vm.runInContext(steps, r); f.promise = r === null ? Promise.resolve(1) : vm.runInContext('Promise.resolve(1)', r); return f; };
  const context = () => vm.createContext({ queueMicrotask });
  const [x, y, z] = [context(), context(), context()];
  for (let i = 0; i < 8; i++) {
    // (what Node does, where a promise of another realm is waited for longer in the last mixture)
    const seen = [];
    for (const makers of [[null, null, null], [x, x, x], [x, y, z], [null, y, y]]) seen.push(sum(await run(makers.map(make))));
    assert.deepStrictEqual(seen, ['984:1315466304', '984:1315466304', '984:1315466304', '984:-1729628984'], `round ${i}`);
  }
  assert.ok(await vm.runInContext('Promise.resolve(1).finally(() => Promise.resolve(2))', x) === 1);
  // the function of `finally` gives something of this or that realm
  for (let i = 0; i < N; i++) for (const r of realms) for (const s of realms) assert.strictEqual(await r.Promise.resolve(i).finally(() => s.Promise.resolve(2)), i);
  await assert.rejects(realms[1].Promise.resolve(1).finally(() => { throw new RangeError('no'); }), RangeError);
  console.log('done');
})();
function sum(text) { let h = 0; for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0; return `${text.length}:${h}`; }
