'use strict';
// What Node's loader of ES modules says and gives where one would hardly look
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process'), { pathToFileURL } = require('url');
const base = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'esm-')));
const file = (name, text) => { const p = path.join(base, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
const own = (s) => `${s}`.replaceAll(base, 'ROOT').split('\n').filter((l) => !/^\s+at |^Node\.js v|^node:|^$/.test(l)).join(' / ');
const told = (e) => `${e.name} ${e.code} | ${own(e.message)} | ${own(e.stack)} | ${Object.getOwnPropertyNames(e).sort()}`;
file('bad.mjs', 'export const a = 1;\nlet b = ;\n'); file('above.mjs', 'import "./bad.mjs"'); file('typed/package.json', '{"type":"module"}'); file('typed/bad.js', 'let b = ;');
file('awaits.mjs', 'await 1; require("fs")'); file('plain.mjs', 'require("fs")'); file('below.mjs', 'import "./plain.mjs"; await 1'); file('bad.cjs', 'let b = ;');
file('main.mjs', 'export const get = (s) => import(s), resolve = (s) => import.meta.resolve(s);');
for (const [name, value] of [['no', false], ['zero', 0], ['nul', null], ['yes', true]]) {
  file(`node_modules/${name}/package.json`, JSON.stringify({ exports: value })); file(`node_modules/${name}/index.js`, 'module.exports = __filename'); file(`node_modules/${name}/sub.js`, 'module.exports = 1');
}
file('node_modules/empty/package.json', '{}');
(async () => {
  const { get, resolve } = await import(pathToFileURL(path.join(base, 'main.mjs')));
  const tries = async (what, f) => { try { const v = await f(); console.log(what, typeof v === 'string' ? own(v) : Object.keys(v).join()); } catch (e) { console.log(what, told(e)); } };
  for (const s of ['./bad.mjs', './above.mjs', './typed/bad.js', './bad.cjs', './awaits.mjs', './plain.mjs', './below.mjs', 'no', 'no/sub.js', 'zero', 'nul', 'yes', 'empty', './plain.mjs/', './nothing/', 'NODE:fs', ' node:fs', 'data:text/javascript,let b = ;']) {
    await tries(`import ${s}`, () => get(s));
    await tries(`resolve ${s}`, () => resolve(s));
  }
  for (const s of ['./bad.mjs', './above.mjs', './typed/bad.js', './bad.cjs', './plain.mjs', 'no', 'no/sub.js']) await tries(`require ${s}`, () => require(s[0] === '.' ? path.join(base, s) : path.join(base, 'node_modules', s)));
  // nobody catches them: the place is printed all the same
  for (const f of ['bad.mjs', 'above.mjs', 'typed/bad.js', 'bad.cjs', 'awaits.mjs', 'plain.mjs']) console.log(f, own(spawnSync(process.execPath, [path.join(base, f)], { encoding: 'utf8', cwd: base }).stderr));
  console.log('-e', own(spawnSync(process.execPath, ['-e', 'await 1; require("fs")'], { encoding: 'utf8', cwd: base }).stderr));
  console.log('rejected', own(spawnSync(process.execPath, ['-e', `import(${JSON.stringify(path.join(base, 'bad.mjs'))})`], { encoding: 'utf8', cwd: base }).stderr));
  // errors of Node have their text for toString() from their class
  let e; try { fs.readFileSync(5.5); } catch (err) { e = err; }
  console.log(Object.hasOwn(e, 'toString'), `${e}`, Object.getPrototypeOf(e) === TypeError.prototype, e.constructor === TypeError);
  fs.rmSync(base, { recursive: true });
})();
