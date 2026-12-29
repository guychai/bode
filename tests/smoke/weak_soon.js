// What a WeakRef was just made for outlives the next collection, as with V8's small ones; it does not stay for good, and gc() lets go of it.
// Flags would hide that the first part is about collections that nobody asks for.
'use strict';
const assert = require('node:assert');
const { setImmediate: turn } = require('node:timers/promises');
const v8 = require('node:v8');

let collections = 0;
const watch = new FinalizationRegistry(() => { collections++; });
/** Goes on until a collection has let go of an object made here. */
async function collection() {
  const before = collections;
  (() => { watch.register({}, 0); })();
  for (let i = 0; collections === before; i++) {
    assert.ok(i < 5000, 'no collection');
    let a = [];
    for (let j = 0; j < 2000; j++) a = [a.length, { j }];
    await turn();
  }
}
/** Made away from this function, so that none of its variables has the object. */
const make = (i) => new WeakRef({ i });

(async () => {
  for (let round = 0; round < 5; round++) {
    await collection();
    const refs = Array.from({ length: 100 }, (_, i) => make(i));
    await turn();
    await collection();
    assert.strictEqual(refs.filter((r) => r.deref() !== undefined).length, 100);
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
