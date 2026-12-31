// What programs and workers do at their end: listeners of 'exit' and what they leave to promises, finalizers, weak references and hooks.
const { spawn } = require('child_process');
const programs = {
  fr_keeps_alive: `const r = new FinalizationRegistry((v) => console.log('fr', v)); (() => { r.register({}, 1); })(); gc(); console.log('main');`,
  fr_register_in: `let n = 0; const r = new FinalizationRegistry((v) => { console.log('fr', v); if (n++ < 3) { (() => r.register({}, v + 1))(); gc(); } }); (() => { r.register({}, 0); })(); gc(); setTimeout(() => console.log('later'), 100);`,
  fr_registry_dies: `(() => { const r = new FinalizationRegistry((v) => console.log('fr', v)); r.register({}, 0); })(); gc(); setTimeout(() => { gc(); console.log('later'); }, 20);`,
  weak_exit: `let w; (() => { w = new WeakRef({ a: 1 }); })(); process.on('exit', () => { gc(); console.log(typeof w.deref()); gc(); console.log(typeof w.deref()); });`,
  gc_in_exit_twice: `process.on('exit', () => { process.on('exit', () => console.log('second')); process.emit('exit', 3); console.log('x', process.exitCode); });`.replace("process.emit('exit', 3);", ''),
  exit_throws_caught: `process.on('uncaughtException', (e) => console.log('un', e.message)); process.on('exit', () => { throw new Error('in exit'); }); process.on('exit', () => console.log('next'));`,
  exit_exit: `let n = 0; process.on('exit', (c) => { console.log('exit', c, n); if (n++ < 3) process.exit(10 + n); });`,
  exit_code_getter: `process.on('exit', () => { process.exitCode = 9; }); process.exit(3);`,
  exit_listener_proxy: `process.exitCode = 4; process.on('exit', new Proxy(() => {}, { apply(t, th, a) { console.log(a.length, a[0]); process.exitCode = 6; } }));`,
  exit_reallyExit: `process.reallyExit = (c) => { console.log('really', c); }; try { process.exit(3); } catch (e) { console.log(e.message); } console.log('after');`,
  exit_emit_replaced: `process.emit = function (n) { console.log('emit', n); return true; }; process.exitCode = 2;`,
  before_exit: `let n = 0; process.on('beforeExit', (c) => { console.log('before', c, n); if (n++ < 2) setImmediate(() => console.log('imm')); }); process.on('exit', () => console.log('exit'));`,
  before_exit_fr: `let n = 0; const r = new FinalizationRegistry((v) => console.log('fr', v)); process.on('beforeExit', () => { console.log('before', n); if (n++ < 2) { (() => r.register({}, n))(); gc(); } });`,
  exit_reject: `process.on('exit', (c) => { console.log('exit', c); Promise.reject(new Error('late')); }); process.on('unhandledRejection', () => console.log('unh'));`,
  hooks_exit: `const ah = require('async_hooks'); let on = 0; const h = ah.createHook({ init(id, t) { if (on) require('fs').writeSync(1, 'init ' + t + '\\n'); }, before() { }, destroy() { if (on) require('fs').writeSync(1, 'destroy\\n'); } }).enable(); process.on('exit', () => { on = 1; Promise.resolve().then(() => {}); setTimeout(() => {}, 1); new ah.AsyncResource('MINE').emitDestroy(); });`,
  hooks_gc_destroy: `const ah = require('async_hooks'); let n = 0; ah.createHook({ destroy(id) { n++; } }).enable(); (() => { for (let i = 0; i < 5; i++) new ah.AsyncResource('X'); })(); gc(); setTimeout(() => console.log(n >= 5), 20);`,
  als_exit: `const { AsyncLocalStorage } = require('async_hooks'); const s = new AsyncLocalStorage(); s.run(5, () => { process.on('exit', () => console.log('exit', s.getStore())); setTimeout(() => { console.log(s.getStore()); process.exit(); }, 1); });`,
  als_fr: `const { AsyncLocalStorage } = require('async_hooks'); const s = new AsyncLocalStorage(); s.run(5, () => { const r = globalThis.r = new FinalizationRegistry(() => console.log('fr', s.getStore())); (() => r.register({}, 1))(); }); s.run(6, () => gc()); setTimeout(() => {}, 20);`,
  als_reject: `const { AsyncLocalStorage } = require('async_hooks'); const s = new AsyncLocalStorage(); process.on('unhandledRejection', () => console.log('unh', s.getStore())); s.run(5, () => { Promise.reject(1); });`,
  finalization: `const f = process.finalization; const o = { n: 1 }; f.register(o, (x, e) => console.log('fin', x.n, e)); f.registerBeforeExit(o, (x, e) => console.log('finb', x.n, e)); process.on('exit', () => console.log('exit'));`,
  finalization_dead: `const f = process.finalization; (() => { f.register({ n: 1 }, (x, e) => console.log('fin', x.n, e)); })(); setTimeout(() => { gc(); setTimeout(() => {}, 5); }, 5);`,
  finalization_in: `const f = process.finalization; const o = {}, p = {}; f.register(o, () => { console.log('o'); f.register(p, () => console.log('late')); f.unregister(o); }); globalThis.k = [o, p];`,
  dispose_exit: `const s = new DisposableStack(); s.defer(() => console.log('d1')); s.defer(() => { console.log('d2'); process.exit(4); }); process.on('exit', (c) => console.log('exit', c)); s.dispose(); console.log('no');`,
  gen_exit: `function* g() { try { yield 1; } finally { console.log('finally'); } } for (const x of g()) { process.on('exit', (c) => console.log('exit', c)); process.exit(3); }`,
  finally_exit: `try { process.exit(2); } finally { console.log('finally'); }`,
  tla_never: `process.on('exit', (c) => { console.log('exit', c); }); import('data:text/javascript,await new Promise(() => {})').then(() => console.log('no'));`,
  worker_end_fr: `const { Worker } = require('worker_threads'); const w = new Worker("const r = new FinalizationRegistry((v) => { console.log('fr', v); }); process.on('exit', () => { (() => r.register({}, 1))(); gc(); console.log('exit'); });", { eval: true }); w.on('exit', (c) => console.log('gone', c)); w.on('error', (e) => console.log(e.message));`,
  worker_exit_in_fr: `const { Worker } = require('worker_threads'); const w = new Worker("const r = new FinalizationRegistry((v) => { process.exit(6); }); (() => { r.register({}, 1); r.register({}, 2); })(); gc(); setInterval(() => {}, 1000);", { eval: true }); w.on('exit', (c) => console.log('gone', c)); w.on('error', (e) => console.log(e.message));`,
  worker_throw_in_fr: `const { Worker } = require('worker_threads'); const w = new Worker("const r = new FinalizationRegistry((v) => { throw new Error('fr' + v); }); (() => { r.register({}, 1); })(); gc(); setInterval(() => {}, 1000);", { eval: true }); w.on('exit', (c) => console.log('gone', c)); w.on('error', (e) => console.log(e.message));`,
  worker_exit_post: `const { Worker } = require('worker_threads'); const w = new Worker("const { parentPort: p } = require('worker_threads'); process.on('exit', (c) => { p.postMessage('bye ' + c); process.exitCode = 3; process.exit(8); });", { eval: true }); w.on('exit', (c) => console.log('gone', c)); w.on('message', (m) => console.log(m));`,
  worker_exit_worker: `const { Worker } = require('worker_threads'); const w = new Worker("const { Worker } = require('worker_threads'); process.on('exit', () => { try { new Worker('setInterval(() => {}, 100)', { eval: true }); console.log('made'); } catch (e) { console.log(e.message); } });", { eval: true }); w.on('exit', (c) => console.log('gone', c));`,
  worker_finalization: `const { Worker } = require('worker_threads'); const w = new Worker("const o = globalThis.o = {}; process.finalization.register(o, (x, e) => console.log('fin', e));", { eval: true }); w.on('exit', (c) => console.log('gone', c));`,
  worker_in_exit: `const { Worker } = require('worker_threads'); process.on('exit', () => { const w = new Worker("console.log('ran')", { eval: true }); console.log('made', w.threadId > 0); });`,
  worker_hooks: `const { Worker } = require('worker_threads'); const w = new Worker("const ah = require('async_hooks'); ah.createHook({ destroy() { throw new Error('hook'); } }).enable(); new ah.AsyncResource('X').emitDestroy(); process.on('exit', (c) => console.log('exit', c));", { eval: true, stderr: true }); w.on('exit', (c) => console.log('gone', c)); w.on('error', (e) => console.log('error', e.message));`,
  stdout_exit: `process.on('exit', () => { process.stdout.write('a'); process.stdout.end('b'); process.stdout.on('finish', () => console.log('no')); try { process.stdout.write('c'); } catch (e) { console.log(e.code); } });`,
  spawn_exit: `process.on('exit', () => { const c = require('child_process'); console.log(String(c.execFileSync('echo', ['hi']))); c.spawn('true').on('exit', () => console.log('no')); });`,
  fr_exit: `const r = new FinalizationRegistry((v) => console.log('fr', v)); process.on('exit', () => { (() => { r.register({}, 1); })(); gc(); console.log('exit'); });`,
  fr_one_job: `let n = 0; const r = new FinalizationRegistry(() => { n++; Promise.resolve().then(() => console.log('micro', n)); process.nextTick(() => console.log('tick', n)); }); (() => { for (let i = 0; i < 3; i++) r.register({}, i); })(); gc();`,
  fr_unregister_in: `const t = {}; let n = 0; const r = new FinalizationRegistry(() => { n++; console.log('fr', r.unregister(t), r.unregister(t)); }); (() => { for (let i = 0; i < 4; i++) r.register({}, i, t); })(); gc(); setTimeout(() => console.log(n, r.unregister(t)), 20);`,
  fr_unregister_due: `const t = {}, u = Symbol('u'); const r = new FinalizationRegistry((v) => console.log('fr', v)); (() => { r.register({}, 'no', t); r.register({}, 'yes', {}); r.register({}, 'nor', u); r.register({}, 'bare'.slice(0, 0) || 'yes'); })(); gc(); console.log(r.unregister(t), r.unregister(t), r.unregister(u)); setTimeout(() => { gc(); console.log(r.unregister(t)); }, 20);`,
  fr_unregister_one: `const t = {}; const r = new FinalizationRegistry((v) => console.log('fr', v)); const s = new FinalizationRegistry((v) => console.log('other', v)); const live = {}; (() => { r.register({}, 1, t); s.register({}, 2, t); r.register(live, 3, t); })(); gc(); console.log(r.unregister(t)); gc(); setTimeout(() => console.log(s.unregister(t), typeof live), 20);`,
};
const body = "Promise.resolve().then(() => { console.log('m1'); queueMicrotask(() => console.log('m2')); process.nextTick(() => console.log('t')); setImmediate(() => console.log('i')); });";
const ends = {
  natural: `process.on('exit', () => { ${body} });`,
  exit: `process.on('exit', () => { ${body} }); process.exit(3);`,
  exit_timer: `process.on('exit', () => { ${body} }); setTimeout(() => process.exit(3), 1);`,
  two: `process.on('exit', () => { ${body} }); process.on('exit', () => console.log('second'));`,
  code: `process.on('exit', () => { Promise.resolve().then(() => { process.exitCode = 9; }); });`,
  exitin: `process.on('exit', () => { Promise.resolve().then(() => { console.log('m'); process.exit(9); }); });`,
  throwin: `process.on('exit', () => { queueMicrotask(() => { throw new Error('mt'); }); });`,
  throwin_un: `process.on('uncaughtException', (e) => console.log('un', e.message)); process.on('exit', () => { queueMicrotask(() => { throw new Error('mt'); }); });`,
  reject: `process.on('exit', () => { Promise.reject(new Error('rj')); });`,
  loop: `process.on('exit', () => { let n = 0; const f = () => { if (n++ < 1000) queueMicrotask(f); else console.log(n); }; f(); });`,
  asyncl: `process.on('exit', async () => { console.log(1); await null; console.log(2); await new Promise((r) => setTimeout(r, 1)); console.log(3); });`,
  uncaught: `process.on('exit', () => { ${body} }); throw new Error('x');`,
  before: `process.nextTick(() => console.log('early')); Promise.resolve().then(() => console.log('pm')); process.on('exit', () => { ${body} }); process.exit(2);`,
  throws: `process.on('exit', () => { ${body} throw new Error('e'); });`,
  undefined_later: `process.on('exit', async () => { await null; process.exitCode = undefined; }); process.exitCode = 5;`,
  tick: `process.on('exit', () => { process.nextTick(() => console.log('t')); console.log('e'); });`,
};
const inWorker = (code) => `const { Worker } = require('worker_threads'); const w = new Worker(${JSON.stringify(code)}, { eval: true }); w.on('exit', (c) => console.log('gone', c)); w.on('error', (e) => console.log('error', e.message));`;
const all = [...Object.entries(programs), ...Object.entries(ends)];
for (const [name, code] of Object.entries(ends)) all.push([`worker ${name}`, inWorker(code)]);
const run = ([name, code]) => new Promise((resolve) => {
  const child = spawn(process.execPath, ['--expose-gc', '-e', code]), out = ['', ''];
  [child.stdout, child.stderr].forEach((s, i) => s.setEncoding('utf8').on('data', (d) => { out[i] += d; }));
  child.on('close', (status, signal) => resolve(`${name} ${signal ?? status} ${JSON.stringify(out[0])} ${out[1].split('\n').find((l) => /^\w*Error/.test(l)) ?? ''}`.trimEnd()));
});
(async () => {
  const results = [];
  let at = 0;
  await Promise.all(Array.from({ length: 3 }, async () => { while (at < all.length) { const i = at++; results[i] = await run(all[i]); } }));
  console.log(results.join('\n'));
})();
