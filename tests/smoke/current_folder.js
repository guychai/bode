'use strict';
// The current folder is asked of the system once, and again after process.chdir(): what a folder that is renamed or
// removed meanwhile gives, here and in a worker.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const { Worker, isMainThread, parentPort } = require('worker_threads');
if (!isMainThread) {
  assert.throws(() => process.chdir('/'), { code: 'ERR_WORKER_UNSUPPORTED_OPERATION' });
  parentPort.on('message', () => parentPort.postMessage(process.cwd()));
} else (async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bode-folder-')), at = (name) => path.join(dir, name);
  for (const name of ['a', 'b', 'e']) fs.mkdirSync(at(name));
  process.chdir(at('a'));
  assert.strictEqual(process.cwd(), at('a'));
  fs.renameSync(at('a'), at('c'));
  assert.strictEqual(process.cwd(), at('a'));
  process.chdir('.');
  assert.strictEqual(process.cwd(), at('c'));
  assert.strictEqual(path.resolve('x'), at('c/x'));
  fs.symlinkSync(at('c'), at('m'));
  process.chdir(at('m'));
  assert.strictEqual(process.cwd(), at('c'));
  assert.throws(() => process.chdir(at('none')), { code: 'ENOENT', syscall: 'chdir', path: at('c'), dest: at('none') });
  assert.throws(() => process.chdir(1), { code: 'ERR_INVALID_ARG_TYPE' });
  assert.strictEqual(process.cwd(), at('c'));
  process.chdir(at('b'));
  fs.rmdirSync(at('b'));
  for (let i = 0; i < 2; i++) assert.throws(() => process.cwd(), { code: 'ENOENT', syscall: 'uv_cwd' });
  assert.throws(() => path.resolve('x'), { code: 'ENOENT', syscall: 'uv_cwd' });
  assert.throws(() => process.chdir(at('none')), { code: 'ENOENT', syscall: 'chdir' });
  process.chdir(dir);
  const worker = new Worker(__filename);
  const ask = () => new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); worker.postMessage(1); });
  assert.strictEqual(await ask(), dir);
  process.chdir(at('e'));
  assert.strictEqual(await ask(), at('e'));
  fs.renameSync(at('e'), at('f'));
  assert.strictEqual(await ask(), at('e'));
  process.chdir('..');
  assert.strictEqual(await ask(), dir);
  await worker.terminate();
  process.chdir(os.tmpdir());
  fs.rmSync(dir, { recursive: true });
  console.log('ok');
})();
