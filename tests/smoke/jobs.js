// Promises, thenables and async functions that change between machine code and the interpreter in the middle of a job, and what comes after them in the queue.
//   bode tests/smoke/jobs.js
'use strict';
const assert = require('node:assert');
const ROUNDS = 400;

/** The order in which some chains go on, with something in each job that machine code leaves for. */
async function order(i) {
  const log = [];
  const odd = { get x() { return i; } };
  const away = (n) => { log.push(n + String(odd.x).length); return [n].concat(i).length; };
  const chains = [
    Promise.resolve(1).then(() => away('a')).then(() => log.push('a2')),
    Promise.resolve({ v: 1 }).finally(() => { away('b'); }).then((o) => log.push('b' + o.v)),
    Promise.reject(new Error('no')).finally(() => i).catch((e) => log.push('c' + e.message)),
    Promise.resolve(2).finally(() => { throw new RangeError('d'); }).then(null, (e) => log.push(e.message)),
    Promise.resolve(3).finally(() => Promise.resolve(9)).then((n) => log.push('e' + n)),
    Promise.resolve({ then(a) { away('f'); a(4); } }).then((n) => log.push('f' + n)),
    Promise.resolve({ then(a, b) { b = b; throw new Error('g'); } }).catch((e) => log.push(e.message)),
    Promise.all([1, Promise.resolve(2), (async () => { await null; away('h'); return 3; })()]).then((l) => log.push('h' + l)),
    Promise.any([Promise.reject(1), Promise.reject(2)]).catch((e) => log.push('i' + e.errors)),
    new Promise((a) => Promise.resolve(5).then(a)).then((n) => log.push('j' + n)),
    (async () => { try { await null; away('k'); await Promise.reject(6); } catch (e) { away('l'); log.push('k' + e); } finally { log.push('k!'); } })(),
  ];
  for (let k = 0; k < 6; k++) queueMicrotask(() => log.push(k));
  await Promise.all(chains);
  return log.join();
}

(async () => {
  const first = await order(1);
  for (let i = 0; i < ROUNDS; i++) assert.strictEqual(await order(i % 10), first);
  assert.strictEqual(first, 'a1,b1,f1,h1,k1,0,1,2,3,4,5,a2,d,f4,g,i1,2,j5,l1,k6,k!,h1,2,3,b1,cno,e3');
  // a module that waits comes to its end
  for (let i = 0; i < ROUNDS / 4; i++) {
    const m = await import(`data:text/javascript,export let n = 0; for (let i = 0; i < 40; i++) { n += await i; } await null; n += ${i};`);
    assert.strictEqual(m.n, 780 + i);
  }
  console.log('ok');
})();
