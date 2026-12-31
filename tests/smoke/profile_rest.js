// What the collector does while a program sleeps is work of the thread, and in a profile it is not a part of the sleep: BODE_GC=rest has it work in each wait.
'use strict';
const { spawnSync } = require('child_process'), { Session } = require('inspector');
if (!process.argv[2]) {
  const { stdout, stderr } = spawnSync(process.execPath, [__filename, 'waits'], { env: { ...process.env, BODE_GC: 'rest' }, encoding: 'utf8' });
  process.stdout.write(stdout + stderr);
} else {
  const s = new Session(), kept = Array.from({ length: 300000 }, (_, i) => ({ i }));
  s.connect();
  s.post('Profiler.enable');
  s.post('Profiler.setSamplingInterval', { interval: 1000 });
  s.post('Profiler.start');
  const from = process.threadCpuUsage(), end = Date.now() + 1500;
  setTimeout(function turn() {
    if (Date.now() < end) { setTimeout(turn, 3); return; }
    const { user, system } = process.threadCpuUsage(from), ms = (user + system) / 1000;
    s.post('Profiler.stop', (err, { profile: { nodes, samples } }) => {
      const idle = new Set(nodes.filter((n) => n.callFrame.functionName === '(idle)').map((n) => n.id)), count = samples.filter((id) => !idle.has(id)).length;
      console.log(kept.length, count >= ms * 0.6 ? 'about as many samples as milliseconds of work' : `${count} samples in ${ms} ms of work`);
    });
  }, 3);
}
