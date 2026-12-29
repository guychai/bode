'use strict';
// What a program is done with goes at the next collection: errors that were caught, in functions and through promises, and what is
// deleted, taken out or overwritten in something that stays.
const assert = require('assert');
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const live = [], refs = new Map();
const mark = (name, o = {}) => { refs.set(name, new WeakRef(o)); return o; };
const from = (name, o, take) => { live.push(o); take(o, mark(name)); };
const kinds = {
  things() {
    from('last property', { a: 1 }, (o, x) => { o.z = x; delete o.z; });
    from('property', { a: 1, m: 0, b: 2 }, (o, x) => { o.m = x; delete o.m; });
    from('overwritten', { m: 0 }, (o, x) => { o.m = x; o.m = 1; });
    from('one of many', Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`k${i}`, i])), (o, x) => { o.z = x; delete o.z; });
    from('deleted element', [1, 2, 3], (o, x) => { o[1] = x; delete o[1]; });
    from('popped', [1], (o, x) => { o.push(x); o.pop(); });
    from('shifted', [1], (o, x) => { o.unshift(x); o.shift(); });
    from('cut off', [1], (o, x) => { o.push(x); o.length = 1; });
    from('spliced', [1, 2], (o, x) => { o.splice(1, 0, x); o.splice(1, 1); });
    from('of a Map', new Map(), (o, x) => { o.set(1, x); o.delete(1); });
    from('key of a Map', new Map(), (o, x) => { o.set(x, 1); o.clear(); });
    from('of a Set', new Set([1]), (o, x) => { o.add(x); o.delete(x); });
  },
  caught() { try { throw mark('caught', new Error('a')); } catch {} },
  finallyLeft() { for (const _ of [1]) { try { throw mark('left by finally', new Error('a')); } finally { continue; } } },
  async awaited() { try { await Promise.reject(mark('awaited', new Error('b'))); } catch {} },
  async inner() { try { await (async () => { await 0; throw mark('of an async function', new Error('c')); })(); } catch {} },
  handled() { return Promise.resolve().then(() => { throw mark('of a then', new Error('d')); }).catch(() => {}); },
  async stepped() { const g = (function* () { yield 1; throw mark('of a generator', new Error('e')); })(); g.next(); try { g.next(); } catch {} },
};
(async () => {
  for (const [name, make] of Object.entries(kinds)) {
    refs.clear();
    await make();
    await wait(1);
    for (let i = 0; i < 3; i++) { gc(); await wait(1); }
    assert.deepStrictEqual([...refs].filter(([, r]) => r.deref()).map(([n]) => n), [], name);
    await wait(1);
  }
  assert.ok(live.length > 0);
  console.log('ok');
})();
