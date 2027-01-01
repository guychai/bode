// What a child wrote before it sent a message is told of before the message, where the parent finds all of it at once. (Where it looks in between, it may be
// the message first, as with Node: what the kernel sees in that moment decides.)
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { fork } = require('child_process');
if (process.argv[2] === 'child') {
  let n = 0;
  process.on('message', () => { console.log('out'); console.error('err'); process.send('done'); fs.writeFileSync(path.join(process.argv[3], `${++n}`), ''); });
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-order-')), nap = new Int32Array(new SharedArrayBuffer(4));
  const child = fork(__filename, ['child', dir], { silent: true });
  let seen = '', n = 0;
  const ask = () => { child.send(1); n++; while (!fs.existsSync(path.join(dir, `${n}`))) Atomics.wait(nap, 0, 0, 1); };
  child.stdout.on('data', () => { seen += 'o'; });
  child.stderr.on('data', () => { seen += 'e'; });
  child.on('message', () => {
    assert.strictEqual(seen, 'oe');
    seen = '';
    if (n < 100) ask(); else { child.disconnect(); fs.rmSync(dir, { recursive: true }); }
  });
  ask();
}
