// Files are parsed on another thread before the program comes to them (src/ahead.blood). Nothing of that may show: each file is as it is when it is loaded.
const fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ahead-')));
const file = (name, text) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const long = (n) => Array.from({ length: n }, (_, i) => `function unused${i}(a, b) { const list = [a, b, ${i}]; return list.map((x) => x + ${i}).filter(Boolean).join('-' + ${i}); }`).join('\n');
const pause = "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);\n";

// a file that is written anew, one that goes away and one that comes, all after the first text was read
file('changes.js', `require('./quiet.js'); const wait = 1;\n${pause}
const fs = require('fs'), write = (n, t) => fs.writeFileSync(__dirname + '/' + n, t);
write('later.js', 'exports.is = "the second text";'); write('comes.js', 'exports.is = "there now";'); fs.rmSync(__dirname + '/goes.js');
write('same-size.js', 'exports.is = "BBBB";');
exports.later = require('./later.js').is;
exports.size = require('./same-size.js').is;
exports.comes = require('./comes.js').is;
try { exports.goes = require('./goes.js').is; } catch (e) { exports.goes = e.code; }`);
file('quiet.js', long(20));
file('later.js', `exports.is = "the first text";\n${long(200)}`);
file('same-size.js', 'exports.is = "AAAA";');
file('goes.js', 'exports.is = "still there";');
console.log('changing files', require(path.join(dir, 'changes.js')));

// what is never loaded may be wrong, or no file at all
const fifo = path.join(dir, 'fifo.js');
execFileSync('mkfifo', [fifo]);
file('broken.js', 'function ( {');
file('conditions.js', `if (globalThis.never) { require('./broken.js'); require('./fifo.js'); require('./nowhere.js'); require('nothing'); require('./data.json'); require('.'); require('..'); require(''); }\n${pause}exports.ok = true;`);
console.log('not loaded', require(path.join(dir, 'conditions.js')));
try { fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); console.log('somebody reads the FIFO'); } catch (e) { console.log('nobody at the FIFO', e.code); }

// errors are the same, at the same place
file('uses-broken.js', `require('./quiet.js');\n${pause}try { require('./broken.js'); } catch (e) { exports.error = e.name + ': ' + e.message + ' at ' + e.stack.split('\\n')[0].replace(__dirname, ''); }`);
console.log(require(path.join(dir, 'uses-broken.js')).error);

// circles, links, packages with and without "exports", folders, a mark at the start, a line for the shell
file('circle/a.js', "exports.early = 1; const b = require('./b'); exports.b = b.a; exports.late = 2;");
file('circle/b.js', "const a = require('./a'); exports.a = Object.keys(a).join();");
file('real/deep/x.js', "exports.file = __filename.slice(-14); exports.y = require('./y').name;");
file('real/deep/y.js', 'exports.name = module.id.slice(-14);');
fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'linked'));
file('node_modules/one/package.json', '{ "name": "one", "version": "1.0.0", "main": "./lib/main" }');
file('node_modules/one/lib/main.js', "exports.name = 'one'; exports.two = require('two'); exports.sub = require('two/features/x');");
file('node_modules/two/package.json', JSON.stringify({ name: 'two', exports: { '.': [{ import: './i.mjs', require: { browser: './no.js', default: './r.js' } }], './features/*': './f/*.cjs', './features/private-*': null } }));
file('node_modules/two/r.js', "module.exports = 'two for require';");
file('node_modules/two/i.mjs', "export default 'two for import';");
file('node_modules/two/f/x.cjs', "module.exports = 'feature x';");
file('folder/index.js', "\ufeffexports.mark = __filename.slice(-15);");
file('shell.js', '#!/usr/bin/env node\nexports.line = new Error("here").stack.split("\\n")[1].match(/:(\\d+:\\d+)/)[1];');
file('many.js', `exports.circle = require('./circle/a'); exports.link = require('./linked/deep/x'); exports.one = require('one');
exports.folder = require('./folder'); exports.shell = require('./shell'); exports.again = require('./linked/../circle/b') === require('./circle/b');`);
console.log(require(path.join(dir, 'many.js')));

// functions of a file that was parsed ahead are as they are: names, text, places, strictness, templates
file('kinds.js', `'use strict'; class A { #p = 1; static s = 'σ'; get p() { return this.#p; } } const tag = (t) => t.raw[0];
exports.all = [new A().p, A.s, A.toString().length, tag\`\\u{1F600}\\n\`, (function () { return this; })(), 0x10n ** 3n, /(?<x>a)/u.exec('a').groups.x, typeof later, (() => arguments.length)()];
function later() {} exports.later = later.toString();
${long(40)}
exports.last = unused39(1, 2); exports.name = unused7.name;`);
file('loads-kinds.js', `exports.kinds = require('./kinds.js');`);
console.log(require(path.join(dir, 'loads-kinds.js')).kinds);

// modules
file('esm/start.mjs', `import './first.mjs'; import two from 'two'; import { b } from './b.mjs'; import * as c from './c.cjs'; import text from './b.mjs?query'; export * from './d.mjs';
export { default as e } from './e.js'; export const all = [two, b, c.name, text];`);
file('esm/first.mjs', `${long(100)}\nexport const nothing = 0;`);
file('esm/b.mjs', "import { all } from './start.mjs'; export const b = () => all.length; export default import.meta.url.slice(-11);");
file('esm/c.cjs', "exports.name = require('./d.mjs').d;");
file('esm/d.mjs', 'export const d = "a module for both";');
file('esm/e.js', "module.exports = 'CommonJS, as no package says otherwise';");
file('typed/package.json', '{ "type": "module" }');
file('typed/x.js', "import { y } from './y.js'; export const x = y + (await 1);");
file('typed/y.js', 'export const y = 41;');
file('typed/uses.cjs', "exports.y = require('./y.js').y;");
(async () => {
  const m = await import(path.join(dir, 'esm/start.mjs'));
  console.log(m.all.map((x) => (typeof x === 'function' ? x() : x)), m.d, m.e);
  console.log((await import(path.join(dir, 'typed/x.js'))).x, require(path.join(dir, 'typed/uses.cjs')).y);
  // the next round finds each file as it is then
  for (let i = 0; i < 3; i++) {
    file('round/top.js', `module.exports = [${i}, require('./under.js'), require('./under2.js')];`);
    file('round/under.js', `module.exports = 'under ${i}';`);
    file('round/under2.js', `module.exports = 'under 2 ${i}';`);
    for (const k of Object.keys(require.cache)) if (k.includes('/round/')) delete require.cache[k];
    console.log(require(path.join(dir, 'round/top.js')));
  }
  fs.rmSync(dir, { recursive: true });
})();
