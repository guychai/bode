// The names of scripts in what NODE_V8_COVERAGE writes: a URL for a file, what a program called it for others, and none for `new Function`.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process'), { pathToFileURL } = require('url');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-coverage-'));
try {
  const file = path.join(dir, 'a.js'), out = path.join(dir, 'out');
  fs.writeFileSync(file, "new Function('return 1')(); new Function('return 2\\n//# sourceURL=named.js')(); const vm = require('vm'); vm.runInThisContext('1', 'x.js'); vm.runInThisContext('2');");
  assert.strictEqual(spawnSync(process.execPath, [file], { env: { ...process.env, NODE_V8_COVERAGE: out } }).status, 0);
  const urls = fs.readdirSync(out).flatMap((f) => JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')).result).map((r) => r.url).filter((u) => !u.startsWith('node:'));
  assert.deepStrictEqual(urls.sort(), ['', 'evalmachine.<anonymous>', pathToFileURL(file).href, 'named.js', 'x.js']);
} finally { fs.rmSync(dir, { recursive: true }); }
