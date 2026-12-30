'use strict';
// The same text compiled again: the code may be the same, what it makes may not. What Node prints is in same_texts.txt. In three things V8 goes too far, and gives what belongs to the first
// load: the objects of tagged templates, the place that `new Function` was called at, and the file that import() is resolved against. Here each load has its own (`ours`).
const FLAGS = ['--experimental-vm-modules', '--no-warnings', '--expose-gc'];
if (!process.execArgv.includes(FLAGS[0])) process.exit(require('child_process').spawnSync(process.execPath, [...FLAGS, __filename], { stdio: 'inherit' }).status ?? 1);
const assert = require('assert'), ours = Boolean(process.versions.bode);
const vm = require('vm'), fs = require('fs'), path = require('path'), os = require('os'), Module = require('module');
const say = (name, ...v) => console.log(`${name}: ${v.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'same-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true }));

// the same text, but the parameters end elsewhere
for (let i = 0; i < 3; i++) {
  say('parameters', new Function('a', '/*x\n) {\n*/ return a')(i));
  try { new Function('a\n) {\n/*x', '*/ return a'); say('parameters', 'none'); } catch (e) { say('parameters', e.name); }
  const Async = (async () => {}).constructor, made = [Async('a', 'return a'), Function('a', 'return a'), Async('a', 'return a')];
  say('kinds', made.map((f) => f.constructor.name + (f === made[0])));
}

const text = `
let count = 0;
class Box { #v = 1; static is(x) { return #v in x; } add() { return this.#v += ++count; } }
function tag(parts) { return parts; }
const list = () => [1, { a: 2 }], re = () => /x/g, part = () => tag\`a\${1}b\`;
return { Box, list, re, part, count: () => ++count, self: function named() { return named; } };`;
const plain = text.replace('tag\\`a\\${1}b\\`', '0').replace(/tag`.*`/, '0');
const ways = {
  compileFunction: (s) => vm.compileFunction(s, ['x'], { filename: '/same.js' })(),
  'compileFunction, no name': (s) => vm.compileFunction(s)(),
  'new Function': (s) => new Function('x', s)(),
  Script: (s) => new vm.Script(`(function () {${s}})()`, { filename: '/same.js' }).runInThisContext(),
  'indirect eval': (s) => (0, eval)(`(function () {${s}})()`),
  'direct eval': (s) => eval(`(function () {${s}})()`),
  'a module': (s) => { const m = new Module(''); m._compile(`module.exports = (function () {${s}})()`, ''); return m.exports; },
};
for (const k in ways) for (const s of [text, plain]) {
  const all = [0, 1, 2, 3].map(() => ways[k](String(s)));
  const [a, b, , d] = all, made = d.list();
  d.self.mark = 1;
  a.Box.prototype.extra = 1;
  if (ours && s === text) assert.notStrictEqual(a.part(), b.part());
  say(k, s === text, a.Box === b.Box, a.self === b.self, b.self.mark, new b.Box().extra, a.Box.is(new b.Box()), a.Box.is(new a.Box()), a.part() === a.part(),
    new a.Box().add(), new a.Box().add(), new b.Box().add(), a.count(), b.count(), made === d.list(), a.re() === b.re(), a.list().concat(b.list()));
}

// names, lines and columns belong to each load
const throws = 'return function thrower() {\n  throw new Error("x"); }';
const where = (f) => { try { f(); } catch (e) { return e.stack.split('\n')[1].trim(); } };
for (const o of [{ filename: '/a.js' }, { filename: '/b.js' }, { filename: '/a.js', lineOffset: 10 }, { filename: '/a.js', columnOffset: 7 }, { filename: '/a.js' }]) say('place', where(vm.compileFunction(throws, [], o)()));
say('params', vm.compileFunction('return typeof a + typeof b', ['a'])(1), vm.compileFunction('return typeof a + typeof b', ['b'])(1), vm.compileFunction('return typeof a + typeof b', ['a', 'b'])(1, 2));
const one = () => new Function('return new Error("y").stack.split("\\n")[1].trim()')(), two = () => new Function('return new Error("y").stack.split("\\n")[1].trim()')();
const short = (s) => s.replaceAll(__dirname, '');
for (let i = 0; i < 2; i++) say('origin', short(one()), one() === one());
if (ours) assert.match(two(), /eval at two \(/);
const mapped = 'return new Error("z").stack.split("\\n")[1].trim()\n//# sourceURL=';
say('sourceURL', short(new Function(mapped + 'first.js')()), short(new Function(mapped + 'second.js')()), short(new Function(mapped + 'first.js')()));
say('toString', String(new Function('a', 'return a')) === String(new Function('a', 'return a')), String(vm.compileFunction('return 1', ['q'])));

// errors come each time
for (let i = 0; i < 3; i++) for (const k of ['compileFunction', 'new Function', 'Script', 'indirect eval']) { try { ways[k]('let a; let a;'); } catch (e) { if (i === 2) say('error', k, e.name, e.message); } }
for (let i = 0; i < 3; i++) { try { new Function('}); (function () {'); say('no error'); } catch (e) { say('ends early', e.name, e.message); } }

// each realm has its own objects
const other = vm.createContext({ who: 'other' });
globalThis.who = 'main';
for (let i = 0; i < 2; i++) {
  say('realms', vm.compileFunction('return [who, [] instanceof Array, Object.getPrototypeOf([]) === arguments[0]]', [], { parsingContext: other })(Array.prototype), vm.compileFunction('return [who, [] instanceof Array, Object.getPrototypeOf([]) === arguments[0]]', [])(Array.prototype));
  say('evals', vm.runInContext('(0, eval)("who + typeof process")', other), (0, eval)('who + typeof process'));
}
const script = new vm.Script('typeof seen === "undefined" ? (globalThis.seen = 1, "first") : "again"'), same = new vm.Script('typeof seen === "undefined" ? (globalThis.seen = 1, "first") : "again"');
say('scripts', script.runInContext(other), same.runInContext(other), same.runInNewContext(), script.runInThisContext());

// declarations of evaluated code
for (let i = 0; i < 3; i++) { say('var', (0, eval)('var fresh = typeof fresh; let inner = 1; function late() { return inner++; } late() + late() + fresh')); if (i === 1) delete globalThis.fresh; }
try { vm.runInThisContext('let fresh2 = 1;'); (0, eval)('var fresh2 = 2;'); } catch (e) { say('conflict', e.name, e.message); }

(async () => {
  // what import() finds depends on who compiled the text
  const load = `module.exports = { a: () => import('./part.mjs'), b: new Function('return import("./part.mjs")'), c: () => (0, eval)('import("./part.mjs")'), d: () => eval('import("./part.mjs")') };`;
  for (const n of ['one', 'two']) { fs.mkdirSync(path.join(dir, n)); fs.writeFileSync(path.join(dir, n, 'part.mjs'), `export default '${n}'`); fs.writeFileSync(path.join(dir, n, 'index.js'), load); }
  const got = [];
  for (let i = 0; i < 2; i++) for (const n of ['one', 'two']) { delete require.cache[path.join(dir, n, 'index.js')]; const m = require(path.join(dir, n)); for (const k of 'abcd') got.push(ours || (k !== 'b' && k !== 'c') ? (await m[k]()).default : n); }
  say('import', got);
  const asked = [];
  for (const n of [1, 2, 1]) await new vm.Script('import("x")', { filename: '/same.js', importModuleDynamically: async () => { asked.push(n); return import('path'); } }).runInThisContext();
  for (const n of [1, 2, 1]) await vm.compileFunction('return import("x")', [], { filename: '/same.js', importModuleDynamically: async () => { asked.push(n); return import('path'); } })();
  say('callbacks', asked);

  // what was compiled before a collection, and after it
  const make = () => vm.compileFunction(plain, ['x'], { filename: '/same.js' })();
  const first = make(), count = first.count;
  for (let i = 0; i < 30; i++) { for (let j = 0; j < 300; j++) new Function(`return ${i * j}; // ${'-'.repeat(500)}`)(); globalThis.gc?.(); make().count(); if (count() !== i + 1) say('count', i); }
  say('after collections', make().count(), count());

  // hot code goes on with functions of another load
  const src = 'let n = 0; const step = (k) => { n += k; return n; }; return (m) => { for (let i = 0; i < m; i++) step(i & 3); return n; };';
  const runs = Array.from({ length: 6 }, () => vm.compileFunction(src)());
  say('hot', runs.map((f, i) => f(1000 * (i + 1))), runs.map((f) => f(10)));
})();
