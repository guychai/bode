// Contexts with a queue of jobs of their own (microtaskMode: 'afterEvaluate'): which job goes to which queue, and when it runs.
'use strict';
const vm = require('vm');
const { AsyncLocalStorage } = require('async_hooks');

async function functionsThatWait() {
  const log = [];
  const make = () => { const c = vm.createContext({ AsyncLocalStorage, log, outer: { call: (f) => f(), promise: Promise.resolve(1), later: () => new Promise((r) => { outerResolve = r; }), then: (p, f) => p.then(f) } }, { microtaskMode: 'afterEvaluate' }); vm.runInContext('globalThis.waiting = new Map(); globalThis.n = 0; globalThis.block = () => new Promise((r) => { waiting.set(n++, r); }); globalThis.go = () => { const all = [...waiting.values()]; waiting.clear(); all.forEach((r) => r()); return all.length; };', c); return c; };
  let outerResolve;
  const step = (c, text) => { vm.runInContext(text, c); log.push('|'); };
  const variants = {
    plain: 'async function f() { log.push("a"); await block(); log.push("b"); await null; log.push("c"); await block(); log.push("d"); } f();',
    als: 'const s = new AsyncLocalStorage(); async function g() { await block(); log.push("in", s.getStore()); return 1; } async function f() { log.push("a"); const x = await s.run(5, g); log.push("b", x, s.getStore()); } f();',
    alsAsync: 'const s = new AsyncLocalStorage(); class Scope { constructor() { this.p = new Promise((_, no) => { this.no = no; }); this.p.catch(() => {}); } run(f) { return s.run(this, this.inner.bind(this, f)); } async inner(f) { return await f(); } } async function f() { log.push("a"); await new Scope().run(async () => { try { return await Promise.race([block().then(() => false), block().then(() => true)]); } finally { log.push("fin"); s.getStore().no(new Error("x")); } }); log.push("b"); } f();',
    race: 'async function f() { log.push("a"); log.push(await Promise.race([block().then(() => 1), block().then(() => 2)])); } f();',
    outerCall: 'async function f() { log.push("a"); await outer.call(async () => { await block(); log.push("in"); }); log.push("b"); } f();',
    outerPromise: 'async function f() { log.push("a"); await outer.promise; log.push("b"); } f();',
    outerThen: 'async function f() { log.push("a"); await outer.then(block(), () => { log.push("then"); }); log.push("b"); } f();',
    thenable: 'async function f() { log.push("a"); await { then(r) { log.push("t"); r(3); } }; log.push("b"); } f();',
    returns: 'async function g() { return block(); } async function f() { await g(); log.push("b"); } f();',
    all: 'async function f() { await Promise.all([block(), block()]); log.push("b"); } f();',
  };
    for (const [name, text] of Object.entries(variants)) {
      log.length = 0; const c = make(); step(c, text); for (let i = 0; i < 3; i++) { step(c, 'log.push(go())'); }
      const now = log.join(' '); await new Promise(setImmediate); step(c, 'log.push(go())'); await new Promise(setImmediate); console.log(name.padEnd(12), now, '  later:', log.join(' ').slice(now.length));
    }
}

async function promisesOfPromises() {
  const log = [];
  const run = async (name, first, ...more) => { log.length = 0; const c = vm.createContext({ log }, { microtaskMode: 'afterEvaluate' }); for (const t of [first, ...more]) { vm.runInContext(t, c); log.push('|'); } const n = log.join(' '); await new Promise(setImmediate); console.log(name.padEnd(10), n, ' later:', log.join(' ').slice(n.length)); };
    const p = 'let r; const p = new Promise((x) => { r = x; });';
    await run('ret', `${p} (async () => p)().then(() => log.push("b"));`, 'r()');
    await run('retdone', `(async () => Promise.resolve(1))().then(() => log.push("b"));`, '1', '2');
    await run('res', `${p} new Promise((x) => x(p)).then(() => log.push("b"));`, 'r()');
    await run('undef', `${p} p.then().then(() => log.push("b"));`, 'r()');
    await run('second', `${p} p.then(undefined, () => {}).then(() => log.push("b"));`, 'r()');
    await run('forEach', `${p} p.then().then(() => log.push("b"));`, '[r].forEach((f) => f())');
    await run('arrow', `${p} p.then().then(() => log.push("b"));`, '(() => r())()');
    await run('catch', `${p} p.catch(() => {}).then(() => log.push("b"));`, 'r()');
    await run('finally', `${p} p.finally(() => {}).then(() => log.push("b"));`, 'r()');
}

async function handlersOfAnotherRealm() {
  const c = vm.createContext({}, { microtaskMode: 'afterEvaluate' });
    for (const f of ['Object.freeze', 'Promise.prototype.then', '((x) => Object.freeze(x))', 'Object.freeze.bind(null)', 'new Proxy(Object.freeze, {})']) {
      const fn = vm.runInContext(f, c), o = {}; Promise.resolve(o).then(fn).catch(() => {}); let ran = 'no'; if (f.includes('then')) { Promise.resolve(o).then(fn).catch(() => { ran = 'threw'; }); }
      await new Promise(setImmediate); console.log(f, 'ran by the main queue:', ran === 'threw' || Object.isFrozen(o)); vm.runInContext('1', c); console.log('   after the other:', Object.isFrozen(o));
    }
    const log = []; c.log = log;
    vm.runInContext('let r; const p = new Promise((x) => { r = x; }); new Promise((x) => x(p)).then(() => log.push("b"));', c); vm.runInContext('r()', c); vm.runInContext('1', c); console.log(log); await new Promise(setImmediate); console.log(log); vm.runInContext('1', c); console.log(log);
    vm.runInContext('new Promise((x) => x({ __proto__: null, then: Promise.prototype.then.bind(Promise.resolve(3)) })).then((x) => log.push(x));', c); console.log(log); await new Promise(setImmediate); console.log(log);
}

functionsThatWait().then(promisesOfPromises).then(handlersOfAnotherRealm);
