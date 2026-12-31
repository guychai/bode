// A large block that nobody holds any more is given back also when the program then only waits, as in Node
'use strict';
const assert = require('node:assert'), fs = require('node:fs');
const mb = () => Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync('/proc/self/status', 'latin1'))[1]) / 1024;
const start = mb();
const use = () => Buffer.alloc(200e6, 1)[1e8];
let t = 0;
setTimeout(() => {
  assert.strictEqual(use(), 1); t = performance.now();
  // the time limit holds, although there is something to do first
  setTimeout(() => {
    assert.ok(performance.now() - t >= 199, `${performance.now() - t}`);
    assert.ok(mb() - start < 60, `${mb() - start} MB are left`);
    console.log('ok');
  }, 200);
}, 10);
