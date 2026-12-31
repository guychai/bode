// Workers begin while functions of one script are hot in several contexts, one of them while a call within another context is open. A copy of the program starts without machine code.
const vm = require('vm'), { Worker, isMainThread, parentPort } = require('worker_threads');
const script = new vm.Script(`(() => { function g(x) { return [x, mark].map((v) => v * 2).join(name); } return (n) => { let s = 0; for (let i = 0; i < n; i++) s += g(i).length; return s + name; }; })()`, { filename: 's.js' });
const make = (n) => script.runInContext(vm.createContext({ name: 'n'.repeat(n + 1), mark: n }));
const all = [0, 1, 2].map(make), show = (what) => what + ' ' + all.map((f) => f(5000)).join(' ') + ' ' + make(4)(5000);
if (isMainThread) (async () => {
  console.log(show('main'));
  for (let i = 0; i < 6; i++) { const got = await Promise.all([1, 2, 3].map(() => new Promise((r) => new Worker(__filename).on('message', r)))); console.log(i, new Set(got).size, got[0], show('main')); }
  // and a worker made while a call within another context is open
  const at = vm.runInContext('(f) => { let s = 0; for (let i = 0; i < 3000; i++) s += f(i); return s; }', vm.createContext({})); let w;
  console.log(at((i) => { if (i === 2000) w = new Worker(__filename); return i; })); w.on('message', (m) => console.log(m, show('end')));
})(); else parentPort.postMessage(show('worker'));
