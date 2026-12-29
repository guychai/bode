// Only for workers as processes: one that still answers before the ids change and not after it is ended as well, though this process has no right to do that by then.
// A signal that stops a process reaches one of its threads first. Here that is one that hardly gets the processor, so the thread that answers runs on for a while.
'use strict';
const fs = require('fs'), { Worker } = require('worker_threads'), { execFileSync, spawn } = require('child_process');
const started = () => new Promise((done) => { const w = new Worker('setInterval(() => {}, 1000)', { eval: true }); w.on('online', () => done(w)); });
const pids = () => fs.readdirSync('/proc').filter((p) => { try { return /^\d+$/.test(p) && fs.readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' ')[1] === String(process.pid); } catch { return false; } });
(async () => {
  const well = await started(), before = pids(), stopped = await started();
  const [pid] = pids().filter((p) => !before.includes(p));
  const cpu = /^Cpus_allowed_list:.*?(\d+)$/m.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1];
  const busy = [1, 2, 3].map(() => spawn('timeout', ['30', 'taskset', '-c', cpu, 'sh', '-c', 'while :; do :; done'], { stdio: 'ignore' }));
  execFileSync('taskset', ['-p', '-c', cpu, pid]); execFileSync('renice', ['-n', '19', '-p', pid]);
  await new Promise((f) => setTimeout(f, 300));
  let ended = false;
  stopped.on('exit', () => { ended = true; });
  const over = Promise.all(busy.map((b) => new Promise((f) => b.on('exit', f))));
  // one that keeps the rights of before says whether it came to that: a remark, as nothing can be sure of it
  const watcher = spawn('timeout', ['20', 'sh', '-c', `until grep -q '^Uid:.1' /proc/${process.pid}/status; do sleep 0.02; done; grep State: /proc/${pid}/status || echo gone`]), saw = [];
  watcher.stdout.on('data', (b) => saw.push(b));
  await new Promise((f) => setTimeout(f, 100));
  process.kill(Number(pid), 'SIGSTOP');
  process.setuid(1);
  await new Promise((f) => setTimeout(f, 100));
  await over;
  console.log('# when the ids had changed, that one was', String(Buffer.concat(saw)).trim());
  console.log('uid', process.getuid(), 'stopped one ended', ended, 'others', pids().map((p) => /^Uid:.*$/m.exec(fs.readFileSync(`/proc/${p}/status`, 'utf8'))[0].replace(/\s+/g, ' ')).join());
  await well.terminate();
  console.log('terminated');
})();
