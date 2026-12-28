// The queues of the event loop were lists, so that a program with a setter on an index of Array.prototype, or one that is read-only, ended with
// "bode: fatal" from a timer, a tick, an immediate or a promise that was rejected. Node keeps its own out of reach. Prints "ok".
//   bode tests/smoke/array_proto_traps.js
'use strict';
const { spawnSync } = require('child_process');

const traps = {
  readOnly(at) { Object.defineProperty(Array.prototype, at, { value: 5, writable: false, configurable: true }); },
  throws(at) { Object.defineProperty(Array.prototype, at, { get() { throw new Error('get'); }, set() { throw new Error('set'); }, configurable: true }); },
  noConstructor() { Object.defineProperty(Array.prototype, 'constructor', { value: null, writable: true, configurable: true }); },
  pushes(at) { Object.defineProperty(Array.prototype, at, { get() { return 7; }, set() { const a = []; a.push(1, 2, 3); }, configurable: true }); },
  // what slice() and map() ask for the class of their result
  noClass() { Array.prototype.constructor += 1; },
  noSpecies() { Object.defineProperty(Array, Symbol.species, { value: 1 }); },
};
const say = (text) => require('fs').writeSync(1, `${text} `);
const ways = {
  exit: ['bye', () => { process.on('exit', () => say('bye')); }],
  timers: ['one two', () => { setTimeout(say, 1, 'one'); setTimeout(say, 1, 'two'); }],
  immediates: ['one two', () => { setImmediate(say, 'one'); setImmediate(say, 'two'); }],
  ticks: ['one,2,3 two', () => { process.nextTick((...a) => say(a), 'one', 2, 3); process.nextTick(say, 'two'); }],
  promises: ['one two', () => { queueMicrotask(() => say('one')); Promise.resolve('two').then(say); }],
  rejections: ['1 2 3', () => { process.on('unhandledRejection', say); for (const x of [1, 2, 3]) Promise.reject(x); }],
  handled: ['1 late handled', () => {
    process.on('unhandledRejection', say).on('rejectionHandled', () => say('handled'));
    const p = Promise.reject(1);
    setTimeout(() => p.catch(() => say('late')), 1);
  }],
  errors: ['Error: x', () => { process.on('uncaughtException', say); setTimeout(() => { throw new Error('x'); }, 1); }],
  files: ['true', () => { require('fs').stat(__filename, (err, s) => say(err ?? s.isFile())); }],
};

const [, , trap, at, way] = process.argv;
if (trap) {
  traps[trap](at);
  ways[way][1]();
} else {
  let bad = 0;
  for (const trap in traps) for (const at of ['1', '2']) for (const way in ways) {
    const { stdout, stderr, status, signal } = spawnSync(process.execPath, [__filename, trap, at, way], { encoding: 'utf8', timeout: 60000 });
    if (stdout.trim() === ways[way][0] && status === 0) continue;
    bad++;
    console.log(`${trap} ${at} ${way}: ${JSON.stringify(stdout)}, ends with ${status ?? signal}, ${stderr.slice(0, 200)}`);
  }
  console.log(bad === 0 ? 'ok' : `${bad} differences`);
}
