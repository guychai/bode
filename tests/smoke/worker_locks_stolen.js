// A lock that another thread steals. (Node 26 ends with a fatal error here: "Cannot create a handle without a HandleScope".)
const { Worker, isMainThread } = require('worker_threads');
if (isMainThread) (async () => {
  const alive = setInterval(() => {}, 1000);
  let thief;
  const shared = navigator.locks.request('stolen', { mode: 'shared' }, () => new Promise(() => {}));
  const got = navigator.locks.request('stolen', { mode: 'shared' }, () => { thief = new Worker(__filename); return new Promise(() => {}); });
  const waits = navigator.locks.request('stolen', () => 'has it after the thief');
  for (const p of [shared, got]) console.log('main lost it:', await p.catch((e) => `${e.name}: ${e.message}`));
  thief.on('message', (m) => console.log(m));
  console.log(await waits);
  clearInterval(alive);
})();
else navigator.locks.request('stolen', { steal: true }, async (lock) => {
  const { held } = await navigator.locks.query();
  require('worker_threads').parentPort.postMessage(`the thief has ${lock.name}: ${held.length}`);
  await new Promise((resolve) => { setTimeout(resolve, 50); });
});
