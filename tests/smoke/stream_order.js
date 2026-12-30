'use strict';
// In which order streams say what, and what push() returns: programs do rely on both.
const assert = require('assert'), { Readable, Writable } = require('stream');
const later = () => new Promise((done) => setTimeout(done, 5));
function source(log, chunks, options) {
  const left = chunks.slice();
  const r = new Readable({ ...options, read() { const c = left.shift(); log.push(`push ${this.push(c === undefined ? null : c)}`); } });
  for (const e of ['end', 'close', 'pause', 'resume']) r.on(e, () => log.push(`r:${e}`));
  return r;
}
function target(log, options) {
  const w = new Writable({ ...options, write(c, e, done) { log.push(`write ${c.length}`); done(); } });
  for (const e of ['drain', 'finish', 'close']) w.on(e, () => log.push(`w:${e}`));
  return w;
}
(async () => {
  // what waits counts until it is taken: also the piece that is just being delivered, if there were more
  let log = [];
  source(log, ['123456789', 'a', '0'.repeat(30), 'bc'], { highWaterMark: 16 }).on('data', (c) => log.push(`data ${c.length}`));
  await later();
  assert.strictEqual(log.join(), 'push true,r:resume,push true,data 9,push false,data 1,push false,data 30,push false,data 2,r:end,r:close');

  log = [];
  source(log, [1, 2, 3].map((n) => Buffer.alloc(n * 10)), { highWaterMark: 16 }).pipe(target(log, { highWaterMark: 1 }));
  await later();
  const buffers = log.join();

  assert.strictEqual(buffers, 'push true,r:resume,push false,write 10,push false,write 20,push false,write 30,r:end,w:finish,r:close,w:close');

  // a stream of objects finishes a tick later than one of bytes
  const orders = [false, true].map((objectMode) => {
    const order = [], w = target(order, { objectMode });
    w.write('a');
    w.end();
    process.nextTick(() => { order.push('tick'); process.nextTick(() => order.push('tick')); });
    return order;
  });
  await later();
  assert.deepStrictEqual(orders.map(String), ['write 1,w:finish,tick,w:close,tick', 'write 1,tick,w:finish,tick,w:close']);

  // a web stream's iterator gives what is there already at once
  const steps = [];
  let ticks = 0, n = 0;
  const web = new ReadableStream({ pull(c) { steps.push(`pull ${ticks}`); if (n === 3) c.close(); else c.enqueue(++n); } });
  (async () => { while (ticks < 20) { await null; ticks++; } })();
  for await (const x of web) steps.push(`${x} ${ticks}`);
  assert.strictEqual(steps.join(), 'pull 0,pull 1,1 4,pull 4,2 5,pull 5,3 6');
  console.log('ok');
})();
