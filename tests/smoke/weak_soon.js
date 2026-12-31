// What a WeakRef was just made for outlives the next collection, as with V8's small ones; it does not stay for good, and gc() lets go of it.
// Flags would hide that the first part is about collections that nobody asks for.
'use strict';
const assert = require('node:assert');
const { setImmediate: turn } = require('node:timers/promises');
const v8 = require('node:v8');
const { PerformanceObserver } = require('node:perf_hooks');

let ended = 0; // collections, told a turn or two later
new PerformanceObserver((list) => { ended += list.getEntries().length; }).observe({ entryTypes: ['gc'] });

let collections = 0;
const watch = new FinalizationRegistry(() => { collections++; });
/** Goes on until a collection has let go of an object made here. */
async function collection() {
  const before = collections;
  (() => { watch.register({}, 0); })();
  for (let i = 0; collections === before; i++) {
    assert.ok(i < 50000, 'no collection');
    let a = [];
    for (let j = 0; j < 200; j++) a = [a.length, { j }];
    await turn();
  }
}
/** Made away from this function, so that none of its variables has the object. */
const make = (i) => new WeakRef({ i });

(async () => {
  // (with BODE_GC there may be two collections where one is meant: such rounds say nothing)
  let told = 0;
  for (let round = 0; told < 5; round++) {
    if (round === 30 && process.env.BODE_GC) break; // two in each of them, which can happen
    assert.ok(round < 100, 'never a single collection');
    await collection();
    await turn(); await turn();
    const before = ended;
    const refs = Array.from({ length: 100 }, (_, i) => make(i));
    await turn();
    await collection();
    const live = refs.filter((r) => r.deref() !== undefined).length;
    await turn(); await turn();
    if (ended - before === 1) { told++; assert.strictEqual(live, 100); }
    await turn();
    await collection();
    await collection();
    // (a number on the stack may look like one of them)
    assert.ok(refs.filter((r) => r.deref() !== undefined).length < 10);
  }
  v8.setFlagsFromString('--expose-gc');
  const gc = require('node:vm').runInNewContext('gc');
  const refs = Array.from({ length: 100 }, (_, i) => make(i));
  await turn();
  gc();
  assert.ok(refs.filter((r) => r.deref() !== undefined).length < 10);
})();
