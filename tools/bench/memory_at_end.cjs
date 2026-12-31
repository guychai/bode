'use strict';
// Loaded first by the programs that tools/bench/memory.mjs measures: notes what the process takes when it ends. The first process of a program counts, and no worker of it.
const fs = require('node:fs'), { isMainThread } = require('node:worker_threads');
const file = process.env.MEMORY_AT_END;
if (isMainThread && file) {
  delete process.env.MEMORY_AT_END;
  process.on('exit', () => fs.writeFileSync(file, fs.readFileSync('/proc/self/status', 'latin1') + fs.readFileSync('/proc/self/smaps_rollup', 'latin1')));
}
