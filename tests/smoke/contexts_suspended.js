// Functions of one script in several contexts: generators, async functions and calls that wait in the middle in one context, while another one has
// all machine code dropped or replaced (a profile, a debugger, a time limit, prototypes that change, contexts that go).
'use strict';
const vm = require('vm'), inspector = require('inspector');
require('v8').setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');
const script = new vm.Script(`(() => {
  function* steps(k) { let s = k; for (let i = 0; ; i++) { const by = yield [s, i].join(name); s = (s + by * mark + i) | 0; if (by < 0) return [s, name]; } }
  function* outer(k) { const got = yield* steps(k); yield got.join(':'); return new Box(got[0]).value(); }
  async function waits(k, on) { let s = k; for (let i = 0; i < 6; i++) { s = (s + await on(i) * mark) | 0; s += [i, k].map((x) => x + mark)[0]; } return name + s; }
  async function* flows(k, on) { try { for (let i = 0; i < 5; i++) yield k + mark * await on(i); } finally { yield name; } }
  class Box { constructor(v) { this.v = v; } value() { return name + (this.v + mark); } get twice() { return this.v * 2 + mark; } }
  function middle(k, call) {
    const box = new Box(k), list = [k, k + 1, k + 2]; let s = 0, t = name;
    for (let i = 0; i < 4; i++) { s += list[i % 3] * mark; const r = call(i, box); s += r + box.v; t += box.value().length; box.v++; }
    return t + s + (list instanceof Array) + box.twice;
  }
  function deep(n, call) { return n === 0 ? call(mark) : deep(n - 1, call) + n * mark; }
  function sorts(list, call) { return list.slice().sort((a, b) => { call(a); return a - b * (mark > 0 ? 1 : -1); }).join(name); }
  function throws(k, call) { try { call(k); return 'no'; } catch (e) { return name + (e instanceof Error) + (e instanceof Array) + (k + mark); } finally { mark += 0; } }
  return { steps, outer, waits, flows, middle, deep, sorts, throws, Box };
})()`, { filename: 'shared.js' });
let made = 0;
const context = () => { const n = made++; const c = vm.createContext({ name: 'c' + n % 5, mark: n % 5 + 1, console }); return { c, f: script.runInContext(c) }; };
const all = [context(), context(), context()];
const warm = ({ f }) => {
  let t = 0;
  for (let i = 0; i < 250; i++) {
    const g = f.steps(i); g.next(); for (let k = 0; k < 6; k++) t += g.next(k).value.length;
    const o = f.outer(i); o.next(); o.next(3); o.next(-1); t += o.next().value.length;
    t += f.middle(i, (j) => j).length + f.deep(5, (m) => m + i) + f.sorts([3, 1, 2], () => 0).length + f.throws(i, () => { throw 1; }).length;
  }
  return t;
};
// what one context does to all others
const session = new inspector.Session(); session.connect();
const post = (what, more) => session.post(what, more, (e) => { if (e) console.log(what, e.message); });
const shakes = {
  profile() { post('Profiler.enable'); post('Profiler.start'); warm(all[1]); post('Profiler.stop'); post('Profiler.disable'); },
  debugger() { post('Debugger.enable'); warm(all[2]); post('Debugger.disable'); warm(all[1]); },
  limit() { vm.runInContext('(() => { let t = 0; for (let i = 0; i < 1e5; i++) t += i; return t; })()', all[1].c, { timeout: 100000 }); warm(all[1]); },
  prototypes() {
    for (const { c } of all) vm.runInContext('Array.prototype.extra = 1; delete Array.prototype.extra; Object.prototype.more = 2; delete Object.prototype.more;', c);
    vm.runInContext('Array.prototype.map = ((was) => function map(f) { return was.call(this, f); })(Array.prototype.map)', all[1].c); warm(all[1]); warm(all[2]);
  },
  goes() { for (let i = 0; i < 6; i++) warm(context()); made -= 6; gc(); warm(all[2]); gc(); },
  others() { for (let i = 0; i < 60; i++) { const f = vm.runInContext(`(function (n) { let s = ${i}; for (let i = 0; i < n; i++) s = (s + i * ${i}) | 0; return s; })`, all[1].c, { filename: `more${i}.js` }); for (let k = 0; k < 60; k++) f(50); } gc(); },
  nested() { all[0].f.middle(1, () => all[1].f.deep(3, () => { shakes.limit(); return all[0].f.deep(2, (m) => m); })); },
};
(async () => {
  for (const one of all) console.log(warm(one));
  for (const [what, shake] of Object.entries(shakes)) {
    const lines = [];
    for (const [i, { f }] of all.entries()) {
      const at = (n, then) => { let k = 0; return (...a) => { if (k++ === n) shake(); return then(...a); }; };
      const g = f.steps(i), o = f.outer(i), half = f.outer(i + 5);
      for (let k = 0; k < 40; k++) { g.next(k); o.next(k); }
      half.next(); half.next(2);
      const promise = f.waits(i, at(3, (k) => k * 2)), flow = f.flows(i, at(2, (k) => Promise.resolve(k)));
      await flow.next();
      shake();
      lines.push(g.next(5).value, o.next(-1).value, o.next().value, half.next(-2).value, half.next().value, g.return(7).value);
      lines.push(await promise); for await (const v of flow) lines.push(v);
      lines.push(f.middle(i, at(2, (k, b) => k + b.v)), f.deep(4, at(0, (m) => m)), f.sorts([5, 3, 4, 1, 2], at(4, () => 0)), f.throws(i, at(0, () => { throw new Error('x'); })));
      lines.push(new f.Box(i).twice);
    }
    console.log(what, lines.join(' '));
  }
  session.disconnect();
})();
