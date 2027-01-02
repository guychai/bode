// A program whose tables have grown once collects at even distances. Long and short ones took turns, and each short one freed all the places that only the long one needed.
const assert = require('assert');
const { spawnSync } = require('child_process');

if (process.argv[2] === 'work') {
  const burst = () => { const many = []; for (let i = 0; i < 700000; i++) many.push({ i, s: `x${i}` }); return many.length; };
  burst();
  // for each of them more work than the time before: somewhere a collection costs too much for short distances, but not for long ones
  const last = [];
  let sum = 0;
  for (const work of [0, 50, 100, 200, 400, 800]) {
    for (let i = 0; i < 3e6 && (work < 400 || i < 1e6); i++) {
      last[i & 255] = { i, s: `y${i}` };
      for (let k = 0; k < work; k++) sum = (sum * 31 + k) | 0;
    }
  }
  process.stdout.write(`${sum !== 1}`);
} else if (process.versions.bode) {
  const env = { ...process.env, BODE_GC: 'log' };
  delete env.BODE_JIT;
  const { stdout, stderr, status } = spawnSync(process.execPath, [__filename, 'work'], { env, encoding: 'utf8' });
  assert.strictEqual(status, 0, stderr);
  assert.strictEqual(stdout, 'true');
  const made = stderr.split('\n').filter((l) => l.includes('objects live')).map((l) => +/(\d+) allocations/.exec(l)[1]);
  assert(made.length > 20, stderr);
  let turns = 0;
  for (let i = 2; i < made.length; i++) if (made[i - 1] > made[i] * 1.5 && made[i - 1] > made[i - 2] * 1.5) turns++;
  assert(turns < 5, `${turns} turns: ${made.join(' ')}`);
}
