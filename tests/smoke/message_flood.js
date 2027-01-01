// Threads that send faster than this one takes their messages: its timers still get their turn.
const { Worker, BroadcastChannel, isMainThread, parentPort, workerData } = require('worker_threads');
if (isMainThread) {
  (async () => {
    for (const kind of ['port', 'broadcast']) {
      // (how many are ready, whether they may begin, whether they are to stop, how many gave up)
      const state = new Int32Array(new SharedArrayBuffer(16)), c = new BroadcastChannel('flood');
      let heard = 0;
      const workers = [0, 1, 2].map(() => new Worker(__filename, { workerData: { kind, state } }));
      for (const w of workers) w.on('message', () => { heard++; });
      c.onmessage = () => { heard++; };
      while (Atomics.load(state, 0) < 3) await new Promise((done) => setTimeout(done, 5));
      Atomics.store(state, 1, 1); Atomics.notify(state, 1);
      // (much waits when the first turn begins)
      for (const from = performance.now(); performance.now() - from < 150;);
      await new Promise((done) => {
        const t = setInterval(() => { if (heard > 0 || Atomics.load(state, 3) > 0) { clearInterval(t); done(); } }, 1);
      });
      console.log(kind, Atomics.load(state, 3) === 0 ? 'the timers had their turn' : 'the timers had to wait for the last message');
      Atomics.store(state, 2, 1);
      await Promise.all(workers.map((w) => w.terminate()));
      c.close();
    }
  })();
} else {
  const { kind, state } = workerData, to = kind === 'port' ? parentPort : new BroadcastChannel('flood'), m = new Map([['k', 'x'.repeat(200)]]);
  Atomics.add(state, 0, 1); Atomics.wait(state, 1, 0);
  for (const until = performance.now() + 6000; Atomics.load(state, 2) === 0;) { to.postMessage({ m, big: 2n ** 200n }); if (performance.now() > until) { Atomics.add(state, 3, 1); break; } }
}
