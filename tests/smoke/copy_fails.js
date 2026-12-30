'use strict';
// A copy that ends half way, as on a full disk, leaves no part of a file behind. Here it is the limit for the size of files that stops it.
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
if (process.argv[2] === undefined) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'copy-'));
  fs.writeFileSync(path.join(dir, 'from'), Buffer.alloc(300000, 'a'));
  try {
    const r = spawnSync('/bin/sh', ['-c', 'ulimit -f 100; exec "$0" "$1" "$2"', process.execPath, __filename, dir], { encoding: 'utf8', timeout: 60000 });
    assert.deepStrictEqual([r.stdout, r.stderr, r.status], ['sync EFBIG [ \'from\' ]\npromise EFBIG [ \'from\' ]\ncp EFBIG [ \'from\' ]\nover EFBIG [ \'from\' ]\n', '', 0]);
  } finally { fs.rmSync(dir, { recursive: true }); }
  console.log('ok');
} else {
  const dir = process.argv[2], from = path.join(dir, 'from'), to = path.join(dir, 'to');
  process.on('SIGXFSZ', () => {});
  (async () => {
    for (const [name, copy] of [
      ['sync', () => fs.copyFileSync(from, to)], ['promise', () => fs.promises.copyFile(from, to)], ['cp', () => fs.promises.cp(from, to)],
      ['over', () => { fs.writeFileSync(to, 'was here'); fs.copyFileSync(from, to); }],
    ]) try { await copy(); } catch (e) { console.log(name, e.code, fs.readdirSync(dir)); }
  })();
}
