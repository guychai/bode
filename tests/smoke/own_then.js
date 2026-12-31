'use strict';
// Promises that have a `then` of their own, the built-in one or another: how many turns each takes, and who is asked.
const { then } = Promise.prototype;
const log = [];
const turns = async (name, f) => { let done = false, n = 0; const p = f(); then.call(p, () => { done = true; }, () => { done = true; }); while (!done) { n++; await null; } log.push(`${name} ${n}`); };
const withThen = (value, how = { value: then }) => Object.defineProperty(Promise.resolve(value), 'then', { __proto__: null, ...how });
(async () => {
  for (let i = 0; i < 300; i++) {
    log.length = 0;
    await turns('plain', () => Promise.resolve(1).then((v) => v));
    await turns('own', () => withThen(1).then((v) => v));
    await turns('own, given back', () => Promise.resolve(1).then(() => withThen(2)));
    await turns('own, resolved with', () => new Promise((r) => r(withThen(2))));
    await turns('own, awaited', async () => await withThen(3));
    await turns('own, returned', async () => withThen(3));
    await turns('own, finally', () => withThen(3).finally(() => withThen(4)));
    await turns('all', () => Promise.all([withThen(1), 2, Promise.resolve(3)]));
    await turns('race', () => Promise.race([withThen(1), 2]));
    let asked = 0;
    await turns('getter', () => Promise.resolve(1).then(() => withThen(2, { get() { asked++; return then; } })));
    await turns('getter, awaited', async () => await withThen(2, { get() { asked++; return then; } }));
    await turns('another', () => Promise.resolve(1).then(() => withThen(2, { value(ok, no) { asked++; return then.call(this, ok, no); } })));
    await turns('two properties', () => Promise.resolve(1).then(() => Object.assign(withThen(2), { x: 1 })));
    const special = withThen(5); special.constructor = class extends Promise { constructor(f) { super(f); asked += 10; } };
    await turns('own constructor', () => then.call(special, (v) => v));
    log.push(`asked ${asked}`);
  }
  console.log(log.join('\n'));
  Promise.prototype.then = function(...args) { log.push('patched'); return then.apply(this, args); };
  log.length = 0;
  await turns('patched, own', () => Promise.resolve(1).finally(() => withThen(2)));
  await turns('patched, plain', () => new Promise((r) => r(Promise.resolve(2))));
  await turns('patched, own again', () => new Promise((r) => r(withThen(2))));
  Promise.prototype.then = then;
  console.log(log.join('\n'));
  const chunks = [];
  const { TransformStream, ReadableStream } = require('node:stream/web');
  const s = ReadableStream.from([1, 2, 3]).pipeThrough(new TransformStream({ transform(c, to) { to.enqueue(c); to.enqueue(-c); } }));
  let tick = 0, on = true; (async () => { while (on) { tick++; await null; } })();
  for await (const c of s) chunks.push(`${c}@${tick}`);
  on = false;
  console.log(chunks.join(' '));
})();
