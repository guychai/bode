// navigator.locks between threads: nobody needs the main thread for it.
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const order = (turn) => ({
  until(n) { while (Atomics.load(turn, 0) < n) Atomics.wait(turn, 0, Atomics.load(turn, 0), 100); },
  next() { Atomics.add(turn, 0, 1); Atomics.notify(turn, 0); },
});
const said = (list) => list.map((l) => `${l.name}:${l.mode}`).join(',') || '-';

if (isMainThread) (async () => {
  const alive = setInterval(() => {}, 1000); // to wait for a lock does not keep a thread running
  const turn = new Int32Array(new SharedArrayBuffer(4)), { until } = order(turn);
  const start = (kind, more) => {
    const w = new Worker(__filename, { workerData: { turn, kind, ...more } });
    w.on('message', (m) => console.log(`${kind}: ${m}`)).on('error', (e) => console.log(kind, 'error', e.message));
    w.ended = new Promise((resolve) => { w.on('exit', resolve); });
    return w;
  };
  // two threads give a lock to each other while this one is busy
  const pair = [start('first'), start('second')];
  until(4);
  console.log('main was busy until both had it');
  await Promise.all(pair.map((w) => w.ended));

  // a thread that ends loses its locks, and those who wait get them
  Atomics.store(turn, 0, 0);
  const holder = start('holder');
  until(1);
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  console.log('main asks:', await navigator.locks.request('kept', { ifAvailable: true }, (lock) => lock), said((await navigator.locks.query()).held));
  const mine = navigator.locks.request('kept', { mode: 'shared' }, (lock) => `main has ${lock.name}, ${lock.mode}`);
  const also = navigator.locks.request('kept', { mode: 'shared' }, async (lock) => { const { held, pending } = await navigator.locks.query(); return said(held.filter((l) => l.name === 'kept')) + pending.some((l) => l.name === 'kept'); });
  const now = await navigator.locks.query();
  console.log('main waits:', said(now.held), said(now.pending));
  await holder.terminate();
  await navigator.locks.request('another', () => {}); // (Node looks for those who wait at the next request only)
  console.log(await mine, '|', await also);

  // withdrawn
  const ac = new AbortController();
  await navigator.locks.request('withdrawn', async () => {
    const waits = navigator.locks.request('withdrawn', { signal: ac.signal }, () => 'never').catch((e) => e.name);
    const behind = navigator.locks.request('withdrawn', { ifAvailable: true }, (l) => l);
    ac.abort();
    console.log(await waits, await behind);
  });
  const odd = ['\ud800', '\udc00', ''].map((name) => navigator.locks.request(name, { ifAvailable: true }, (l) => l !== null && new Promise((resolve) => { setTimeout(resolve, 5, l.name.length); })));
  console.log('names of their own:', await Promise.all(odd));

  // many at once, in the order in which they asked
  const done = [], many = [];
  await navigator.locks.request('many', () => { for (let i = 0; i < 500; i++) many.push(navigator.locks.request('many', () => { done.push(i); })); });
  await Promise.all(many);
  console.log('many:', done.length, done.every((v, i) => v === i));
  clearInterval(alive);
})();
else {
  const { kind } = workerData, { until, next } = order(workerData.turn);
  (async () => {
    if (kind === 'first') {
      await navigator.locks.request('between', async () => { next(); until(2); await new Promise((resolve) => { setTimeout(resolve, 10); }); parentPort.postMessage('had it'); });
      next();
    } else if (kind === 'second') {
      until(1);
      const waits = navigator.locks.request('between', () => { parentPort.postMessage('had it after the first'); });
      next();
      const alive = setInterval(() => {}, 1000);
      await waits;
      clearInterval(alive);
      next();
    } else {
      navigator.locks.request('kept', () => new Promise(() => { next(); setInterval(() => {}, 1000); }));
    }
  })();
}
