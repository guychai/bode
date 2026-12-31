'use strict';
// --check names the file in an error as Node does, also when it is a module: with its path, not a URL.
const { spawnSync } = require('child_process'), assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-names-'));
for (const [name, text] of [['a.mjs', 'import "fs";\nlet a b;'], ['b.cjs', 'let a b;'], ['c.js', 'export {};\nlet a b;'], ['d.js', 'let a b;']]) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  const { status, stderr } = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  assert.deepStrictEqual([status, stderr.split('\n').slice(0, 3)], [1, [`${file}:${text.split('\n').length}`, 'let a b;', '      ^']]);
}
fs.rmSync(dir, { recursive: true });
console.log('ok');
