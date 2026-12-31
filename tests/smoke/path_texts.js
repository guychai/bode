// The functions of node:path on many texts, and what the loaders do with paths: links, files replaced and removed while a program loads, names that a URL has to encode.
const path = require('path'), fs = require('fs'), os = require('os'), { pathToFileURL } = require('url'), { createHash } = require('crypto');
const parts = ['', '.', '..', '...', 'a', 'b c', '.x', 'x.', 'ü', '\ud800', 'long-name.tar.gz', 'node_modules', '%41', 'C:', '\\'];
let seed = 7;
const next = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const make = () => { let s = next(2) ? '/' : ''; for (let i = next(7); i > 0; i--) s += parts[next(parts.length)] + (next(5) ? '/' : ''); return s; };
const sum = createHash('sha1'), shown = [], { posix } = path;
for (let i = 0; i < 20000; i++) {
  const a = make(), b = make(), c = `/r/${make()}`;
  const got = [posix.normalize(a), posix.join(a, b), posix.resolve(c, a), posix.resolve(c, a, b), posix.dirname(a), posix.basename(a), posix.basename(a, '.gz'), posix.extname(a), posix.relative(c, `/r/${b}`), pathToFileURL(c + a).href];
  sum.update(JSON.stringify([a, b, c, got]));
  if (i % 2500 === 0) shown.push([a, b, c, ...got]);
}
console.log(shown, sum.digest('hex'));
for (const p of ['', '/', '//', '///', '.', './', '..', '../', '/..', '/../', 'a/..', 'a/../', '/a/..', '/a/../', 'a//b', '//a', '//a/', 'a/', '../../a/../..', '/./a/./']) console.log(JSON.stringify([p, posix.normalize(p), posix.dirname(p), posix.basename(p), posix.join('q', p), posix.resolve('/w', p)]));
// joined strings, and parts of others
const deep = ['x', 'y'].reduce((s, x) => `${s}/${x}/../${x}`, '/some/longer/folder/name'.slice(5));
console.log(posix.normalize(deep), posix.dirname(deep), deep.length);

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'paths-')));
const file = (name, text) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const where = "exports.file = __filename.slice(module.paths.at(-1).length && __dirname.lastIndexOf('/') + 1); exports.paths = module.paths.length - __dirname.split('/').length;";
file('one/a.js', where); file('one/b.js', where); file('odd #1/a%20ü.js', where); file('node_modules/p/node_modules/q/index.js', 'exports.paths = module.paths.slice(0, 2).map((p) => p.split("/").slice(-3).join("/"));');
fs.symlinkSync(path.join(dir, 'one/a.js'), path.join(dir, 'one/link.js'));
fs.symlinkSync(path.join(dir, 'one'), path.join(dir, 'two'));
fs.symlinkSync('one/link.js', path.join(dir, 'twice.js'));
for (const f of ['one/a.js', 'one/b.js', 'one/link.js', 'two/a.js', 'two/link.js', 'twice.js', 'odd #1/a%20ü.js', 'one/../two//b.js', 'one/a']) { const e = require(`${dir}/${f}`); console.log(f, e.file, e.paths); }
console.log(require(`${dir}/node_modules/p/node_modules/q`).paths, Object.keys(require.cache).filter((k) => k.startsWith(dir)).length);
// a program that puts something in the place of fs.realpathSync is asked
const was = fs.realpathSync, asked = [];
file('one/c.js', where);
fs.realpathSync = function(p, ...more) { if (p.startsWith(dir)) asked.push(p.slice(dir.length)); return was.call(this, p, ...more); };
require(`${dir}/two/c.js`);
fs.realpathSync = was;
console.log(asked);
// what is there is looked for once while the program loads: Node finds a file that is gone and cannot read it
file('gone.js', 'exports.x = 1;');
require.resolve(`${dir}/gone.js`);
fs.rmSync(`${dir}/gone.js`);
try { require(`${dir}/gone.js`); } catch (e) { console.log('while it loads:', e.code); }
setTimeout(() => {
  file('late.js', 'exports.x = 1;');
  require.resolve(`${dir}/late.js`);
  fs.rmSync(`${dir}/late.js`);
  try { require(`${dir}/late.js`); } catch (e) { console.log('afterwards:', e.code); }
  fs.rmSync(dir, { recursive: true });
}, 1);
