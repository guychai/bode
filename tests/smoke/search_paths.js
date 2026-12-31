'use strict';
// --no-global-search-paths: neither NODE_PATH nor the folders in the home directory are searched for modules, however the option is given.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'search-'));
try {
  for (const [folder, text] of [['.node_modules', 'home'], ['given', 'given']]) {
    fs.mkdirSync(path.join(dir, folder));
    fs.writeFileSync(path.join(dir, folder, `${text}-module.js`), `module.exports = '${text}';`);
  }
  const code = "const get = (m) => { try { return require(m); } catch (e) { return e.code; } }; [get('home-module'), get('given-module'), require('module').globalPaths.length > 0].join()";
  const run = (args, env) => execFileSync(process.execPath, [...args, '-p', code], { encoding: 'utf8', cwd: dir, env: { ...process.env, HOME: dir, NODE_PATH: path.join(dir, 'given'), ...env } }).trim();
  assert.strictEqual(run([]), 'home,given,true');
  assert.strictEqual(run(['--no-global-search-paths']), 'MODULE_NOT_FOUND,MODULE_NOT_FOUND,false');
  assert.strictEqual(run([], { NODE_OPTIONS: '--no-global-search-paths' }), 'MODULE_NOT_FOUND,MODULE_NOT_FOUND,false');
  assert.strictEqual(run(['--global-search-paths']), 'home,given,true');
} finally { fs.rmSync(dir, { recursive: true }); }
console.log('ok');
