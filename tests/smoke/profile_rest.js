// The collector is in a profile also if it only works while the program sleeps, as with BODE_GC=rest after each turn: that is no part of the sleep.
'use strict';
const { spawnSync } = require('child_process'), { Session } = require('inspector');
if (!process.argv[2]) {
  const { stdout, stderr } = spawnSync(process.execPath, [__filename, 'waits'], { env: { ...process.env, BODE_GC: 'rest' }, encoding: 'utf8' });
  process.stdout.write(stdout + stderr);
} else {
  const s = new Session(), kept = [];
  s.connect();
  s.post('Profiler.enable');
  s.post('Profiler.setSamplingInterval', { interval: 200 });
  s.post('Profiler.start');
  let turns = 0;
  setTimeout(function turn() {
    kept[turns++ % 50] = Array.from({ length: 1500 }, (_, i) => ({ i }));
    if (turns < 300) { setTimeout(turn, 3); return; }
    s.post('Profiler.stop', (err, { profile: { nodes, samples } }) => {
      const id = nodes.find((n) => n.callFrame.functionName === '(garbage collector)')?.id, count = samples.filter((x) => x === id).length;
      console.log(count >= 40 ? 'the collector has samples' : `the collector has ${count} of ${samples.length} samples`);
    });
  }, 3);
}
