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
  console.log('ok');
})();
