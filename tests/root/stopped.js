// Only for workers as processes: one that does not answer is ended before the ids change, instead of staying root.
'use strict';
const fs = require('fs'), { Worker } = require('worker_threads');
const started = () => new Promise((done) => { const w = new Worker('setInterval(() => {}, 1000)', { eval: true }); w.on('online', () => done(w)); });
const pids = () => fs.readdirSync('/proc').filter((p) => { try { return /^\d+$/.test(p) && fs.readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' ')[1] === String(process.pid); } catch { return false; } });
(async () => {
  const well = await started(), before = pids(), stopped = await started();
  const [pid] = pids().filter((p) => !before.includes(p));
  process.kill(Number(pid), 'SIGSTOP');
  let ended = false;
  stopped.on('exit', () => { ended = true; });
  process.setuid(1);
  await new Promise((f) => setTimeout(f, 100));
  console.log('uid', process.getuid(), 'stopped one ended', ended, 'others', pids().map((p) => /^Uid:.*$/m.exec(fs.readFileSync(`/proc/${p}/status`, 'utf8'))[0].replace(/\s+/g, ' ')).join());
  await well.terminate();
  console.log('terminated');
})();
