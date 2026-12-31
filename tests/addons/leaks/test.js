'use strict';
// Does memory come back from what addons make and drop? Each kind of thing is made over and over in a process of its own, until the memory of that has its size, and then more often:
// it must not grow by that, and the finalizers must have run. Memory grows in steps, and some come late; a leak is what grows in each of four stretches.
//   node tests/addons/leaks/test.js [KIND...]       tells how much each grew
const { spawn } = require('child_process');
const os = require('os');

// How often a kind is made less than others, as it takes longer or is larger
const less = { 'direct.contexts': 100, 'direct.cpuProfiles': 100, 'direct.heapProfiles': 200, 'direct.templates': 5, 'direct.loops': 10, 'direct.scopes': 5, 'napi.scopes': 5, 'direct.manyHandles': 20, 'napi.manyHandles': 20,
  'direct.scripts': 2, 'napi.scripts': 2, 'napi.classes': 2, 'napi.threadSafeFunctionOfThread': 4, 'direct.collections': 2 };
// These call back, and the next ones wait for it
const later = new Set(['napi.asyncWork', 'napi.threadSafeFunction', 'napi.threadSafeFunctionOfThread', 'direct.works', 'direct.timers', 'direct.asyncs', 'direct.idles']);
const kRounds = 4000, kBytes = 60; // so much for each round, in each stretch, is a leak

async function one(name, times) {
  const [file, kind] = name.split('.'), addon = require(`./build/${file}.node`), make = addon[kind], turn = () => new Promise(setImmediate);
  const rounds = Math.ceil(kRounds * times / (less[name] ?? 1)), every = Math.ceil(1000 / (less[name] ?? 1)), kept = [];
  let waiting = 0, over;
  const back = later.has(name) ? () => { if (--waiting === 0) over?.(); } : () => { kept.length = 0; kept.push({ a: [1] }); };
  const calls = name === 'napi.threadSafeFunction' ? 3 : 1;
  const run = async (n) => {
    for (let i = 0; i < n; i++) {
      if (later.has(name)) waiting += calls;
      make(back);
      if (i % 50 === 49 || i === n - 1) { if (waiting > 0) await new Promise((resolve) => { over = resolve; }); over = undefined; await turn(); }
      // (or what grows is the room for what is made between two collections)
      if (i % every === every - 1) global.gc();
    }
    for (let i = 0; i < 3; i++) { global.gc(); await turn(); }
    return process.memoryUsage.rss();
  };
  await run(rounds);
  let before = await run(rounds);
  const steps = [];
  for (let i = 0; i < 4; i++) { const now = await run(rounds); steps.push(now - before); before = now; }
  const [made, gone] = addon.count();
  process.send([steps, rounds, made - gone]);
}

const [, , ...args] = process.argv;
if (process.send) one(args[0], Number(args[1])).then(() => process.disconnect());
else {
  const names = args.length > 0 ? args : ['napi', 'direct'].flatMap((f) => Object.keys(require(`./build/${f}.node`)).filter((k) => k !== 'count').map((k) => `${f}.${k}`));
  const measure = (name, times) => new Promise((resolve) => {
    let said;
    spawn(process.execPath, ['--expose-gc', '--no-warnings', __filename, name, `${times}`], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] }).on('message', (m) => { said = m; }).on('close', (code, signal) => resolve(said ?? `ended with ${signal ?? code}`));
  });
  const look = async (name) => {
    let r = await measure(name, 1);
    // what only looks like it does not grow by as much for each round if there are more of them
    const grows = ([steps, rounds]) => Math.min(...steps) > Math.max(rounds * kBytes, 1e5);
    if (typeof r !== 'string' && grows(r)) r = await measure(name, 5);
    if (typeof r === 'string') return r;
    if (args.length > 0) return `${r[0].map((b) => (b / 1e6).toFixed(1)).join(', ')} MB in ${r[1]} rounds each, ${r[2]} left`;
    // (a few of the last ones may still wait for a collection)
    return grows(r) ? 'GROWS' : r[2] > 100 ? 'NOT ALL FINALIZED' : 'fine';
  };
  const results = new Map(), waiting = [...names];
  const worker = async () => { while (waiting.length > 0) { const name = waiting.shift(); results.set(name, await look(name)); } };
  Promise.all(Array.from({ length: Math.min(4, os.availableParallelism()) }, worker)).then(() => { for (const n of names) console.log(n, results.get(n)); });
}
