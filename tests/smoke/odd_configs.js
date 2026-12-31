'use strict';
// Files that are only looked at on the way to a program: a package.json that is a link to itself, and numbers and names in node.config.json that nobody can mean. Node prints the same.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bode-odd-')));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const show = (text) => String(text).replaceAll(dir, 'DIR').split('\n')[0];

(async () => {
  const loop = path.join(dir, 'node_modules/loop');
  fs.mkdirSync(loop, { recursive: true });
  fs.symlinkSync('package.json', path.join(loop, 'package.json'));
  fs.writeFileSync(path.join(loop, 'index.js'), '');
  fs.writeFileSync(path.join(dir, 'use.js'), 'module.exports = [(s) => require(s), (s) => require.resolve(s), (s) => import(s)];');
  for (const f of require(path.join(dir, 'use.js'))) {
    for (const s of ['loop', 'loop/index.js']) try { console.log(s, show(await f(s))); } catch (e) { console.log(s, e.name, e.code, show(e.message)); }
  }
  for (const text of ['1.5', '1e400', '99999999999999999999', '-1', '"5"', 'null', '20000']) {
    fs.writeFileSync(path.join(dir, 'node.config.json'), `{"nodeOptions":{"max-http-header-size":${text}}}`);
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--no-warnings', '--experimental-default-config-file', '-p', 'http.maxHeaderSize'], { cwd: dir, encoding: 'utf8' });
    console.log(text, status, stdout.trim(), show(stderr));
  }
  for (const text of ['{"nonsense":{}}', '{"__proto__":{"nodeOptions":{}}}', '{"nodeOptions":{"__proto__":1}}']) {
    fs.writeFileSync(path.join(dir, 'node.config.json'), text);
    const { status, stderr } = spawnSync(process.execPath, ['--no-warnings', '--experimental-default-config-file', '-p', '1'], { cwd: dir, encoding: 'utf8' });
    console.log(text, status, show(stderr));
  }
})();
