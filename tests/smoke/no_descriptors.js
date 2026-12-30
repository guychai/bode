'use strict';
// A process that may open no more files: each operation says EMFILE, none hangs, and once one is closed everything works again. (Asynchronous operations on
// files waited for ever: the thread pool, made with the first of them, had no descriptor to wake the event loop with, and took number 0 for one.)
const assert = require('node:assert'), fs = require('node:fs'), { spawnSync } = require('node:child_process');
if (process.argv[2] !== 'child') {
  const r = spawnSync('/bin/sh', ['-c', 'ulimit -n 40; exec "$0" "$1" child', process.execPath, __filename], { encoding: 'utf8', timeout: 60000, input: 'text' });
  assert.strictEqual(r.stderr, '');
  assert.strictEqual(r.stdout, 'pbkdf2 32\nreadFile EMFILE\nstat true\nstream EMFILE\nwriteFile EMFILE\nspawn EMFILE\nlisten EMFILE\nafter true\ninput text\n');
  assert.strictEqual(r.status, 0);
  console.log('ok');
} else {
  const held = [];
  try { for (;;) held.push(fs.openSync('/dev/null')); } catch (e) { assert.strictEqual(e.code, 'EMFILE'); }
  const said = [], note = async (name, f) => { try { said.push(`${name} ${await f()}`); } catch (e) { said.push(`${name} ${e.code}`); } };
  const event = (emitter, name) => new Promise((resolve, reject) => emitter.on('error', reject).on(name, resolve));
  (async () => {
    await note('pbkdf2', async () => (await require('node:util').promisify(require('node:crypto').pbkdf2)('a', 'b', 1, 32, 'sha256')).length);
    await note('readFile', () => fs.promises.readFile(__filename));
    await note('stat', async () => (await fs.promises.stat(__filename)).isFile());
    await note('stream', () => event(fs.createReadStream(__filename), 'data'));
    await note('writeFile', () => fs.promises.writeFile('/tmp/not-written', ''));
    await note('spawn', () => event(require('node:child_process').spawn('true'), 'exit'));
    await note('listen', () => event(require('node:net').createServer().listen(0), 'listening'));
    for (const fd of held) fs.closeSync(fd);
    await note('after', async () => (await fs.promises.readFile(__filename, 'utf8')).includes('after'));
    await note('input', async () => { let text = ''; for await (const d of process.stdin) text += d; return text; });
    console.log(said.join('\n'));
  })();
}
