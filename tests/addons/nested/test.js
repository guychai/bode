'use strict';
const turn = require('./build/binding.node'), fs = require('fs'), { Worker, isMainThread, parentPort } = require('worker_threads');
const ONCE = 1, NOWAIT = 2, say = isMainThread ? console.log : (...a) => parentPort.postMessage(a.join(' '));
const wait = (start) => { let done = false, r; start((e, v) => { done = true; r = e ? e.code : v; }); while (!done) { process._tickCallback(); if (!done) turn(ONCE); } return r; };
// in the main script
say(wait((cb) => setTimeout(cb, 20, null, 'timer')), wait((cb) => setImmediate(cb, null, 'immediate')), wait((cb) => fs.readFile(__filename, 'utf8', (e, t) => cb(e, t.length > 9))), wait((cb) => fs.stat('/no/such/place', cb)));
say(wait((cb) => require('zlib').deflate('abc', (e, b) => cb(e, b.length))), wait((cb) => Promise.resolve(1).then((v) => setTimeout(cb, 1, null, v))), wait((cb) => require('child_process').exec('echo hey', cb)));
// inside callbacks of all kinds, also one inside another
const order = [];
setTimeout(() => {
  order.push('outer'); setTimeout(() => order.push('later'), 1); // (Node waits for ever for a timer as long as the one that runs)
  say(wait((cb) => setTimeout(() => cb(null, wait((c) => setTimeout(c, 7, null, 'two deep'))), 6)));
  order.push('end');
}, 5);
setTimeout(() => order.push('same list'), 5);
setImmediate(() => { say(wait((cb) => setImmediate(cb, null, 'immediate in immediate'))); });
setTimeout(() => {
  say(order.join());
  fs.stat(__filename, () => { say(wait((cb) => fs.stat(__filename, (e, s) => cb(e, s.size > 0)))); });
  setTimeout(() => {
    turn(NOWAIT);
    if (isMainThread) new Worker(__filename).on('message', say).on('exit', (c) => say('worker', c));
  }, 50);
}, 100);
