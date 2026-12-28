// What a program does to `length` of typed arrays must not swallow its output: once, all of it was lost without an error.
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const at = path.join(os.tmpdir(), `bode-traps-${process.pid}`);
if (process.argv[2] === 'child') {
  Object.defineProperty(Uint8Array.prototype, 'length', { value: {}, writable: true, configurable: true });
  console.log('log');
  fs.writeSync(1, 'sync\n');
  console.error('error');
} else {
  const shown = [];
  for (const file of [false, true]) {
    const out = file ? fs.openSync(at, 'w') : 'pipe';
    const r = spawnSync(process.execPath, [__filename, 'child'], { stdio: ['ignore', out, 'pipe'], encoding: 'utf8' });
    if (file) fs.closeSync(out);
    shown.push([r.status, file ? fs.readFileSync(at, 'utf8') : r.stdout, r.stderr]);
  }
  fs.rmSync(at, { force: true });
  const want = JSON.stringify([[0, 'log\nsync\n', 'error\n'], [0, 'log\nsync\n', 'error\n']]);
  if (JSON.stringify(shown) !== want) { console.error(JSON.stringify(shown)); process.exit(1); }
}
