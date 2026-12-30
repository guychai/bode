// What the parent ignored or held back is not ignored in the program: `sh -c 'node server.js & ...'` starts it with SIGINT ignored.
// (Node prints the same.)
'use strict';
const assert = require('assert'), { spawnSync } = require('child_process');
if (process.argv[2] === 'child') {
  setTimeout(() => { console.log('still here'); process.exit(3); }, 5000);
  process.kill(process.pid, process.argv[3]);
  return;
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT', 'SIGUSR2']) {
  const r = spawnSync('/bin/sh', ['-c', `trap '' ${signal.slice(3)}; exec "$0" "$1" child ${signal}`, process.execPath, __filename], { encoding: 'utf8' });
  assert.deepStrictEqual([r.signal, r.stdout], [signal, ''], signal);
}
// writing to a closed pipe is still an error, not the end
const r = spawnSync('/bin/sh', ['-c', `"$0" -e 'process.stdout.on("error", (e) => { process.stderr.write(e.code); }); setTimeout(() => process.stdout.write("x"), 300)' | true`, process.execPath], { encoding: 'utf8' });
assert.strictEqual(r.stderr, 'EPIPE');
