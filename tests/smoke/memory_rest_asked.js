// A server with a large heap cleans up when nobody asks for anything; who comes meanwhile does not wait until that is over
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), net = require('node:net'), { fork } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
if (process.argv[2] === 'server') {
  process.on('disconnect', () => process.exit());
  const kept = Array.from({ length: 700 }, (_, i) => Array.from({ length: 1000 }, (_, k) => ({ id: i * 1000 + k, on: true, next: { a: i, b: k, c: null } })));
  net.createServer((s) => s.on('data', (d) => {
    // garbage, enough for a collection to be worth it, or a look at one of the objects that live
    if (d[0] === 119) for (let i = 0, l = []; i < 500000; i++) { l.push({ i, text: i }); if (l.length > 10000) l = []; }
    let sum = 0;
    for (const part of kept) for (let i = d[0] % 7; i < 1000; i += 97) sum += part[i].id + part[i].next.b;
    s.write(`${sum}\n`);
  })).listen(0, '127.0.0.1', function () { process.send(this.address().port); });
} else {
  const child = fork(__filename, ['server']);
  child.once('message', async (port) => {
    const s = net.connect(port, '127.0.0.1').setNoDelay(true);
    const ask = (what) => new Promise((done) => { const t = performance.now(); s.once('data', (d) => done([performance.now() - t, `${d}`])); s.write(what); });
    // how long its main thread has run, in ms
    const ran = () => Number(fs.readFileSync(`/proc/${child.pid}/task/${child.pid}/schedstat`, 'latin1').split(' ')[0]) / 1e6;
    const [, sum] = await ask('a');
    /** When the server does something although nobody asks; false if it never does, as Node. */
    const works = async (ms) => { await sleep(50); const had = ran(), end = performance.now() + ms; while (performance.now() < end) { if (ran() - had > 1) return true; await sleep(1); } return false; };
    await ask('w');
    await sleep(50);
    const before = ran();
    // the first time all of it, until nothing was done for a while
    if (await works(9000)) for (let had = -1; had !== ran();) { had = ran(); await sleep(1500); }
    const whole = ran() - before;
    const waits = [];
    for (let i = 0; i < 5 && whole > 0; i++) {
      await ask('w');
      if (!await works(9000)) break;
      const [ms, again] = await ask('a');
      assert.strictEqual(again, sum);
      waits.push(ms);
    }
    waits.sort((a, b) => a - b);
    // a server without such work has nothing to stop (Node does a little now and then)
    if (whole > 20 && waits.length === 5) assert.ok(waits[2] < Math.max(whole / 3, 10), `a request waited ${waits.map((x) => x.toFixed(1))} ms, all of the work takes ${whole.toFixed(1)}`);
    assert.strictEqual((await ask('a'))[1], sum);
    console.log('ok');
    child.kill(); s.destroy();
  });
}
