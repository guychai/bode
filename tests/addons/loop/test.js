'use strict';
// Cleanup hooks that need the event loop of their thread at its end: they wait for a thread, for work and for a timer. The addon tells what happened.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const addon = require('./build/binding.node');
if (!isMainThread) {
  parentPort.postMessage([addon.loop(), typeof addon.number()]);
  if (workerData === 'exit') process.exit(2);
  if (workerData === 'stop') setInterval(() => {}, 1000);
} else {
  const own = addon.loop();
  const run = (how, quiet) => new Promise((resolve) => {
    const w = new Worker(__filename, { workerData: how });
    w.on('message', ([loop, type]) => { if (typeof loop !== 'bigint' || type !== 'number') console.log('wrong', loop, type); if (how === 'stop') w.terminate(); });
    // (what the addon writes and this may come in any order)
    w.on('exit', (code) => { if (!quiet) console.log(how, code); resolve(code); });
  });
  (async () => {
    for (const how of ['end', 'exit', 'stop']) await run(how);
    console.log(await Promise.all(Array.from({ length: 6 }, () => run('stop', true))));
    if (own !== addon.loop()) console.log('another loop');
  })();
}
