// The stacks of failed calls of the file system: none for a callback, as nothing of the program was running, and that of the caller else.
'use strict';
const assert = require('assert'), fs = require('fs');
const none = '/no/such/place';
const lines = (e) => e.stack.split('\n').slice(1);
let left = 0;
const later = (name, ...args) => { left++; fs[name](...args, (e) => { left--; assert.strictEqual(e.code, 'ENOENT', name); assert.strictEqual(e.stack, `Error: ${e.message}`, name); }); };
for (const name of ['readFile', 'stat', 'lstat', 'open', 'readdir', 'mkdir', 'unlink', 'access', 'rm', 'realpath', 'opendir', 'readlink', 'truncate']) later(name, none);
later('readdir', none, { recursive: true });
for (const name of ['link', 'rename', 'copyFile', 'writeFile', 'appendFile']) later(name, none, 'x');
later('writeFile', none, 'x', { flush: true });
fs.realpath.native(none, (e) => { assert.deepStrictEqual([e.syscall, e.path, lines(e)], ['realpath', none, []]); });
fs.createReadStream(none).on('error', (e) => assert.deepStrictEqual(lines(e), []));

for (const [name, ...args] of [['readFileSync'], ['statSync'], ['openSync'], ['readdirSync'], ['rmSync'], ['opendirSync'], ['mkdirSync'], ['truncateSync'], ['writeFileSync', 'x'], ['appendFileSync', 'x']]) {
  (function caller() {
    try { fs[name](none, ...args); } catch (e) {
      const at = lines(e), here = at.findIndex((l) => l.includes('caller'));
      assert(here > 0 && here <= 3, `${name}\n${e.stack}`);
      assert(at.slice(0, here).every((l) => / at (Object\.|fs\.)?\w+Sync /.test(l)), `${name}\n${e.stack}`);
      return;
    }
    assert.fail(name);
  })();
}
(async function caller() {
  for (const [name, syscall, path] of [['realpath', 'realpath', none], ['stat', 'stat', none], ['readFile', 'open', none]]) {
    const e = await fs.promises[name](none).catch((e) => e);
    assert.deepStrictEqual([e.syscall, e.path], [syscall, path], name);
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
process.on('exit', () => assert.strictEqual(left, 0));
