'use strict';
// What programs see of files where Node's own tests do not look: what `rm` leaves alone, texts of errors, handles in use.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-files-'));
const at = (...names) => path.join(dir, ...names);
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const thrown = (f) => { try { f(); } catch (e) { return e; } return undefined; };
const refused = (p) => p.then(() => undefined, (e) => e);
const plain = (e) => e.stack.split('\n')[0];

(async () => {
  // a link that is removed takes nothing of what it points to with it, however it is written
  for (const [i, remove] of [
    (p) => fs.promises.rm(p, { recursive: true }),
    (p) => new Promise((done, fail) => fs.rm(p, { recursive: true }, (e) => (e ? fail(e) : done()))),
    async (p) => fs.rmSync(p, { recursive: true }),
  ].entries()) {
    for (const end of i === 2 ? [''] : ['', '/']) { // (`rmSync('link/')` follows the link in Node too)
      const real = at(`real${i}${end.length}`), link = at(`link${i}${end.length}`);
      fs.mkdirSync(real);
      fs.writeFileSync(path.join(real, 'kept'), 'kept');
      fs.symlinkSync(real, link);
      await refused(remove(link + end));
      assert.strictEqual(fs.readFileSync(path.join(real, 'kept'), 'utf8'), 'kept', `way ${i}, '${end}'`);
    }
  }

  // errors of `cpSync` that Node throws natively do not name their code in the stack
  fs.mkdirSync(at('d'));
  fs.writeFileSync(at('f'), 'text');
  const copied = thrown(() => fs.cpSync(at('d'), at('d2')));
  assert.strictEqual(copied.code, 'ERR_FS_EISDIR');
  assert.ok(!plain(copied).includes('['), plain(copied));
  const inside = thrown(() => fs.cpSync(at('d'), at('d', 'e'), { recursive: true }));
  assert.strictEqual(inside.code, 'ERR_FS_CP_EINVAL');
  assert.ok(inside.message.includes('subdirectory of self'), inside.message);

  // a handle that is closed while it reads waits for the reading, and says that it is closed afterwards
  const handle = await fs.promises.open(at('f'));
  const reading = handle.readFile('utf8');
  await handle.close();
  assert.strictEqual(await reading, 'text');
  assert.strictEqual(handle.fd, -1);
  const late = await refused(handle.read(Buffer.alloc(1)));
  assert.strictEqual(late.message, 'file closed');
  assert.strictEqual(late.code, 'EBADF');
  assert.strictEqual(late.syscall, 'read');

  // `mkdir` says what it made first, in the way the path was written
  const cwd = process.cwd();
  process.chdir(dir);
  assert.strictEqual(fs.mkdirSync('m1/x/y', { recursive: true }), 'm1');
  assert.strictEqual(await fs.promises.mkdir('./m2/x', { recursive: true }), './m2');
  assert.strictEqual(fs.mkdirSync('m1/x/z/', { recursive: true }), 'm1/x/z/');
  assert.strictEqual(fs.mkdirSync('m1/x/z', { recursive: true }), undefined);
  process.chdir(cwd);
  assert.match((await refused(fs.promises.mkdir(at('m3'), { mode: 'x' }))).message, /^The argument 'mode' must be/);
  assert.match(thrown(() => fs.mkdirSync(at('m3'), { mode: 'x' })).message, /^The property 'options\.mode' must be/);

  // a file that is open only for writing: who reads it later learns its name
  assert.strictEqual((await refused(fs.promises.readFile(at('f'), { flag: 'a' }))).path, at('f'));
  assert.strictEqual(thrown(() => fs.readFileSync(at('f'), { flag: 'a' })).path, undefined);
  // the size is looked at once the file is open, but for callbacks
  assert.strictEqual(thrown(() => fs.truncateSync(at('nope'), 'x')).code, 'ENOENT');
  assert.strictEqual((await refused(fs.promises.truncate(at('nope'), 'x'))).code, 'ENOENT');
  assert.strictEqual(thrown(() => fs.truncate(at('nope'), 'x', () => {})).code, 'ERR_INVALID_ARG_TYPE');

  // nothing is written too, and places that are no whole numbers are none
  const only = fs.openSync(at('f'), 'r'), both = fs.openSync(at('f'), 'r+');
  for (const nothing of ['', Buffer.alloc(0)]) assert.strictEqual(thrown(() => fs.writeSync(only, nothing)).code, 'EBADF');
  assert.strictEqual(fs.writevSync(only, []), 0);
  assert.strictEqual(thrown(() => fs.readvSync(only, [])).code, 'EINVAL');
  fs.writeSync(both, 'ab', 1.5);
  assert.strictEqual(fs.readFileSync(at('f'), 'utf8'), 'abxt');
  fs.closeSync(only);
  fs.closeSync(both);
  console.log('ok');
})();
