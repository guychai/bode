// An entry of the compile cache that has become a pipe nobody writes into is not waited for, but made anew.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cache-pipe-'));
try {
  const cache = path.join(dir, 'cache'), program = path.join(dir, 'a.js');
  fs.writeFileSync(program, 'console.log("ran")');
  const run = () => spawnSync(process.execPath, [program], { env: { ...process.env, NODE_COMPILE_CACHE: cache }, encoding: 'utf8', timeout: 20000 });
  const files = () => fs.readdirSync(cache, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory());
  assert.strictEqual(run().stdout, 'ran\n');
  const entries = files().map((e) => path.join(e.parentPath, e.name));
  for (const file of entries) { fs.rmSync(file); execFileSync('mkfifo', ['-m', '600', file]); }
  const second = run();
  assert.ok(entries.length > 0);
  assert.deepStrictEqual([second.signal, second.stdout], [null, 'ran\n']);
  assert.ok(files().every((e) => e.isFile()));
} finally { fs.rmSync(dir, { recursive: true }); }
