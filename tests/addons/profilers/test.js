'use strict';
// What profilers do that see more than V8 tells: the frame of AsyncLocalStorage in memory, a handler of their own for the signal of samples, and more memory when the
// heap is nearly full.
const { AsyncLocalStorage, executionAsyncId } = require('async_hooks');
const { spawnSync } = require('child_process');
const addon = require('./build/binding.node');
const say = (...what) => console.log(...what);

function frames() {
  const als = new AsyncLocalStorage(), others = Array.from({ length: 5 }, () => new AsyncLocalStorage());
  addon.setKey(als);
  say(addon.frame(), addon.read());
  als.run({}, () => {
    say(addon.frame(), addon.read());
    addon.put(7);
    say(addon.read());
    others.forEach((o, i) => { o.enterWith(i); addon.put(10 + i); say(addon.read(), o.getStore()); });
    addon.put();
    say(addon.read(), addon.frame());
  });
  say(addon.frame(), addon.read());
}

const work = (ms) => { const end = performance.now() + ms; let n = 0; const list = []; while (performance.now() < end) { for (let i = 0; i < 500; i++) n += Math.sqrt(i); list.push({ n }); if (list.length > 1000) list.length = 0; } return n; };
async function samples() {
  const als = new AsyncLocalStorage();
  addon.setKey(als);
  for (const refuse of [false, true]) {
    say('signal of its own', addon.start(refuse));
    const ids = [];
    const part = (n) => als.run({}, () => { addon.put(n); return new Promise((resolve) => { setImmediate(() => { ids[n] = executionAsyncId(); work(150); resolve(); }); }); });
    await part(1);
    await part(2);
    const [within, all, calls, seen] = addon.stop();

    if (refuse) { say(within, all < 20, calls); continue; }
    // (V8 has others besides, at least the first and the last one)
    say(within > 30, within <= calls && calls - within < 10, calls > 30);
    for (const n of [1, 2]) { const mine = seen.filter(([v]) => v === n); say(n, mine.length > 15, mine.filter(([, id]) => id === ids[n]).length > mine.length * 0.9); }
  }
}

/** Samples come while the program sleeps, too. */
async function sleeps() {
  addon.start(false);
  for (let i = 0; i < 40; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  const [within, , calls] = addon.stop();
  say('asleep', calls > 20, within > 20);
}

/** Few objects of which each stands for much memory: that alone has to bring collections. */
async function heavy() {
  let gone = 0;
  const registry = new FinalizationRegistry(() => { gone++; });
  for (let i = 0; i < 2000; i++) {
    registry.register(addon.make(61440));
    if (i % 100 === 99) await new Promise(setImmediate);
  }
  await new Promise(setImmediate);
  say('collected', gone > 1000, addon.reported() < 1000 * 61440);
}

function fill(limit, times, back) {
  const kept = [], calls = [], before = addon.limit();
  addon.watch(times, (n) => { calls.push(n); if (n === times) kept.length = 0; }, back);
  while (calls.length < times) { const a = []; for (let i = 0; i < 1000; i++) a.push({ i, text: `${i}` }); kept.push(a); }
  say('told', calls.join(), addon.limit() > before);
  if (back) { kept.length = 0; global.gc(); global.gc(); say('back', addon.limit() === before); }
}

const [, , part] = process.argv;
if (part === 'fill') fill(40, 2, false);
else if (part === 'back') fill(40, 1, true);
else if (part === 'frames') frames();
else {
  say('empty', addon.empty());
  frames();
  samples().then(sleeps).then(heavy).then(() => {
    for (const args of [['--no-async-context-frame', __filename, 'frames'], ['--max-old-space-size=40', '--expose-gc', __filename, 'fill'], ['--max-old-space-size=40', '--expose-gc', __filename, 'back']]) {
      const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
      say(r.stdout + r.stderr.slice(0, 600), r.status);
    }
  });
}
