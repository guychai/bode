// What a module imports is read by machine code. It shows what the other module has at that moment, through all ways to import it.
const assert = require('node:assert');
const warm = (fn) => { let r; for (let i = 0; i < 3000; i++) r = fn(i); return r; };
const made = (text) => import('data:text/javascript,' + encodeURIComponent(text));
(async () => {
  const dir = require('node:url').pathToFileURL(__dirname + '/modules/imports/').href;
  const user = await made(`
    import twice, { fixed, big, sym, nothing, text, count, quiet, kind, old, Kept, Swapped, same, other, change, swap, a0, a9, setFar } from '${dir}values.mjs';
    import { counted, twice as also, all } from '${dir}again.mjs';
    export const constants = (i) => [fixed + i, big + 1n, typeof sym, nothing, text.length, quiet, same(i), twice(i), also(i), new Kept().get()].join();
    export const changing = () => [count, counted, all.count, old, typeof kind].join();
    export const sum = () => { let n = 0; for (let i = 0; i < 10; i++) { n += count; change(i); n += count; } return n; };
    export const between = () => { const was = count; return [count, change(0), count - was].join(); };
    export const swapped = () => other() + new Swapped().get();
    export const spread = (list) => { list.push(...all.text); return Math.max(...[count, old]); };
    export const far = () => a0 + a9;
    export const assign = () => { count = 1; };
    export { change, swap, setFar };`);
  assert.strictEqual(warm(user.constants), '3009,8,symbol,,3,5,3000,5998,5998,kept');
  assert.strictEqual(warm(user.changing), '0,0,0,1,number');
  let n = 0;
  for (let i = 0; i < 1000; i++) {
    user.change(i); n++;
    const kind = ['number', 'string', 'object', 'undefined', 'object'][i % 5];
    assert.strictEqual(user.changing(), [n, n, n, 1 + 2 * n, kind].join());
  }
  for (let i = 0; i < 500; i++) { assert.strictEqual(user.sum(), 20 * n + 100); n += 10; }
  for (let i = 0; i < 2000; i++) { assert.strictEqual(user.between(), [n, '', 1].join()); n++; }
  assert.strictEqual(warm(() => user.spread([])), 1 + 2 * n);
  assert.strictEqual(warm(user.swapped), 'firstfirst');
  user.swap();
  assert.strictEqual(warm(user.swapped), 'secondsecond');
  assert.strictEqual(warm(user.far), 9);
  user.setFar('x');
  assert.strictEqual(warm(user.far), 'xx');
  for (let i = 0; i < 2000; i++) assert.throws(user.assign, TypeError);

  // members of a namespace, also one that is not known until it runs, and names that are not there
  const spaces = await made(`
    import * as v from '${dir}values.mjs'; import * as again from '${dir}again.mjs'; import * as other from '${dir}assigned.mjs';
    export const read = (i) => [v.fixed, v.big, typeof v.sym, v.nothing, v.missing, v.same(i), v.default(i), again.twice(i), again.all.text, new v.Kept().get()].join();
    export const count = () => { v.change(0); return v.count - again.counted + again.all.count - again.count; };
    export const either = (i) => (i % 2 ? v : other)[Symbol.toStringTag] + (i % 2 ? v : other).fixed;
    export const set = () => { v.count = 1; };
    export const local = async () => { const m = await import('${dir}values.mjs'); let r = 0; for (let i = 0; i < 2000; i++) r += m.fixed + m.same(i); return r; };
    export const list = () => { const a = []; a.push(...v.text); return a.join('') + Object.keys(again.all).length; };`);
  assert.strictEqual(warm(spaces.read), '10,7,symbol,,,3000,5998,5998,abc,kept');
  assert.strictEqual(warm(spaces.count), 0);
  assert.strictEqual(warm(spaces.either), 'Module10');
  assert.strictEqual(spaces.either(0), 'Moduleundefined');
  assert.strictEqual(await spaces.local(), 2021000);
  assert.strictEqual(warm(spaces.list), 'abc' + Object.keys(await import(`${dir}values.mjs`)).length);
  for (let i = 0; i < 2000; i++) assert.throws(spaces.set, { name: 'TypeError', message: "Cannot assign to property 'count' of [object Module]" });

  // a member that has no value yet, below other values on the stack
  const early = await made(`import * as own from '${dir}early.mjs'; export const seen = own.seen, ask = own.ask;`);
  assert.deepStrictEqual(early.seen, ['a', 'ReferenceError', 'a', 'ReferenceError']);
  assert.deepStrictEqual(warm(early.ask), ['a', 1, 'a', 2]);

  // all ways to give a name another value
  const names = 'nested, byPattern, byRest, byFor, byIn, byCount, byLogic, byDefault, byParen, ByClass, shown, again';
  const moved = await made(`
    import named, { ${names}, move, all } from '${dir}assigned.mjs'; import * as ns from '${dir}assigned.mjs';
    export { move, all };
    export const plain = () => [nested(), byPattern, typeof byRest, byFor, byIn, byCount, byLogic, byDefault, byParen, ByClass.name2, named(), shown, again].join();
    export const members = () => [ns.nested(), ns.byPattern, typeof ns.byRest, ns.byFor, ns.byIn, ns.byCount, ns.byLogic, ns.byDefault, ns.byParen, ns.ByClass.name2, ns.default(), ns.shown, ns.again].join();`);
  for (const want of ['a,a,string,a,a,0,a,a,a,a,a,a,y', 'b,b,object,b,b,1,b,b,b,b,b,b,y']) {
    for (const f of [moved.all, moved.plain, moved.members]) assert.strictEqual(warm(f), want);
    moved.move();
  }
  const evals = await made(`import { one, two, three, run } from '${dir}evals.mjs'; export const ask = () => [one, two(), three].join(); export { run };`);
  assert.strictEqual(warm(evals.ask), '1,2,3');
  evals.run("one = 'x'; two = () => 'y'");
  assert.strictEqual(warm(evals.ask), 'x,y,3');

  // before the other module ran
  const right = await import(`${dir}right.mjs`);
  assert.strictEqual(warm(right.from), 'now,fixed,ReferenceError,ReferenceError,early');

  // the names that built-in modules export follow their object only when told to
  const fs = require('node:fs'), { syncBuiltinESMExports } = require('node:module');
  const reads = await made("import { existsSync } from 'node:fs'; export const ask = () => existsSync('.');");
  assert.strictEqual(warm(reads.ask), true);
  const was = fs.existsSync;
  fs.existsSync = () => 'mine';
  assert.strictEqual(warm(reads.ask), true);
  syncBuiltinESMExports();
  assert.strictEqual(warm(reads.ask), 'mine');
  fs.existsSync = was;
  syncBuiltinESMExports();
  assert.strictEqual(warm(reads.ask), true);

  // modules that come and go: numbers of scopes and functions are given to others
  const { execFileSync } = require('node:child_process');
  const text = `
    const vm = require('node:vm');
    const one = async (i) => {
      const dep = new vm.SourceTextModule('export const k = { v: ' + i + ' }; export let n = ' + i + '; export const add = () => ++n; export function f() { return k.v; }');
      const m = new vm.SourceTextModule("import { k, n, add, f } from 'dep'; export const get = () => k.v + f() + n; export const go = () => { add(); return n; };");
      await m.link(() => dep); await m.evaluate();
      for (let j = 0; j < 1500; j++) if (m.namespace.get() !== 3 * i) throw new Error(i + ' ' + m.namespace.get());
      for (let j = 0; j < 1500; j++) if (m.namespace.go() !== i + 1 + j) throw new Error('changed ' + i);
    };
    (async () => { for (let i = 0; i < 60; i++) { await one(i); if (i % 5 === 0) gc(); } console.log('fine'); })();`;
  assert.strictEqual(execFileSync(process.execPath, ['--expose-gc', '--experimental-vm-modules', '--no-warnings', '-e', text], { encoding: 'utf8' }), 'fine\n');
  console.log('ok');
})();
