// Symbols in weak collections and references: they go when nobody has them, and what is stored under or as one stays what it is.
const { equal } = require('assert'); require('v8').setFlagsFromString('--expose-gc'); const gc = require('vm').runInNewContext('gc');
const wm = new WeakMap(), ws = new WeakSet(), objs = [];
const turn = () => new Promise(setImmediate);
(async () => {
  for (let i = 0; i < 500; i++) { const o = {}; objs.push(o); wm.set(o, Symbol('v' + i)); }
  (() => { for (let i = 0; i < 500; i++) { const s = Symbol('k' + i); wm.set(s, { i }); ws.add(s); } })();
  for (let r = 0; r < 4; r++) { await turn(); gc(); }
  const fresh = []; for (let i = 0; i < 2000; i++) fresh.push(Symbol('n' + i));
  let wrong = 0; objs.forEach((o, i) => { if (wm.get(o)?.description !== 'v' + i) wrong++; });
  equal(wrong, 0);
  equal(fresh.filter((s) => wm.has(s)).length, 0); equal(fresh.filter((s) => ws.has(s)).length, 0);
  // chains: a symbol key whose value holds the next symbol
  const cm = new WeakMap(); let first = Symbol('c0'); { let s = first; for (let i = 1; i < 50; i++) { const n = Symbol('c' + i); cm.set(s, i & 1 ? n : { n }); s = n; } }
  for (let r = 0; r < 3; r++) { await turn(); gc(); }
  let s = first, n = 0; while (cm.has(s)) { const v = cm.get(s); s = typeof v === 'symbol' ? v : v.n; n++; } equal(n, 49); equal(s.description, 'c49');
  // names of properties and private methods keep symbols
  const refs = []; const keep = (() => { const s = Symbol('p'); refs.push(new WeakRef(s)); return { [s]: 1 }; })();
  const cls = (() => { const s = Symbol('q'); refs.push(new WeakRef(s)); return class { [s] = 5; }; })();
  for (let r = 0; r < 3; r++) { await turn(); gc(); }
  equal(refs.map((r) => r.deref()?.description).join(), 'p,q'); equal(Object.getOwnPropertySymbols(new cls()).length, 1); equal(Object.getOwnPropertySymbols(keep).length, 1);
  let told = 0; const reg = globalThis.reg = new FinalizationRegistry((v) => { told += v; });
  const refs2 = []; (() => { for (let i = 0; i < 300; i++) { const s = Symbol(); reg.register(s, 1, s); refs2.push(new WeakRef(s)); } })();
  const tok = Symbol('token'); reg.register({}, 1000, tok); equal(reg.unregister(tok), true);
  for (let r = 0; r < 4; r++) { await turn(); gc(); } await new Promise((r) => setTimeout(r, 20));
  equal(told > 290, true); equal(refs2.filter((r) => r.deref()).length < 10, true);
})();
