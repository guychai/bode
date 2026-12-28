// The program lies where its new user may not go: threads start all the same. (tools/roottest.sh, which gives it such a place)
'use strict';
const { Worker } = require('worker_threads'), start = () => new Promise((done, failed) => new Worker("require('worker_threads').parentPort.postMessage(process.getuid() + ' ' + process.execPath.split('/').length)", { eval: true }).on('message', done).on('error', failed));
(async () => {
  console.log(await start());
  process.setgroups([]); process.setgid(1); process.setuid(1);
  try { require('fs').statSync(process.execPath); console.log('not locked'); } catch (e) { console.log(e.code); }
  console.log(await start(), await start());
})();
