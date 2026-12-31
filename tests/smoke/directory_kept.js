// What process.cwd() remembers: chdir() gives it up, workers see where the main thread has gone, and a snapshot that was made elsewhere begins where it is started. Prints "ok".
//   bode tests/smoke/directory_kept.js
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), { spawnSync } = require('child_process'), { Worker } = require('worker_threads');

const top = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'directory-kept-')));
const one = path.join(top, 'one'), two = path.join(top, 'two');
fs.mkdirSync(one);
fs.mkdirSync(two);
process.on('exit', () => { process.chdir(path.dirname(top)); fs.rmSync(top, { recursive: true, force: true }); });

process.cwd();
process.chdir(one);
assert.strictEqual(process.cwd(), one);
assert.strictEqual(path.resolve('x'), path.join(one, 'x'));
process.chdir('../two');
assert.strictEqual(process.cwd(), two);
assert.throws(() => process.chdir('nowhere'), { code: 'ENOENT', path: two, dest: 'nowhere' });
assert.strictEqual(process.cwd(), two);

fs.writeFileSync(path.join(top, 'main.js'), `const then = process.cwd();
require('v8').startupSnapshot.setDeserializeMainFunction(() => console.log(JSON.stringify([then, process.cwd()])));`);
const run = (cwd, ...args) => {
  const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
};
run(one, '--snapshot-blob', '../blob', '--build-snapshot', '../main.js');
assert.deepStrictEqual(JSON.parse(run(two, '--snapshot-blob', '../blob')), [one, two]);

const worker = new Worker(`const { parentPort } = require('worker_threads');
process.cwd();
parentPort.on('message', () => { parentPort.postMessage(process.cwd()); parentPort.close(); });
parentPort.postMessage('ready');`, { eval: true });
worker.on('message', (m) => {
  if (m === 'ready') { process.chdir(one); worker.postMessage('go'); return; }
  assert.strictEqual(m, one);
  console.log('ok');
});
