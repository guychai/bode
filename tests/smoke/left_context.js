// The async context that is current when something without one of its own runs: 'rejectionHandled', 'beforeExit' and 'exit'.
'use strict';
const assert = require('assert');
const { AsyncLocalStorage } = require('async_hooks');
const store = new AsyncLocalStorage(), seen = [];
const note = (name) => seen.push(`${name}: ${store.getStore()}`);
process.on('uncaughtException', () => note('uncaught'));
process.on('unhandledRejection', () => note('unhandled'));
process.on('rejectionHandled', () => note('handled'));
process.on('beforeExit', () => note('beforeExit'));
process.on('exit', () => {
  note('exit');
  assert.deepStrictEqual(seen, [
    'job: script', 'unhandled: script', 'caught: script', 'handled: undefined', // what the script entered ended with it
    'uncaught: tick', 'unhandled: timer', 'caught: later', 'handled: tick', // what a callback that throws has entered stays
    'beforeExit: undefined', 'exit: undefined',
  ]);
});
store.enterWith('script');
Promise.resolve().then(() => note('job'));
const first = Promise.reject(1);
setTimeout(() => first.catch(() => note('caught')), 2);
let second;
setTimeout(() => {
  store.enterWith('timer');
  second = Promise.reject(2);
  process.nextTick(() => { store.enterWith('tick'); throw new Error('of a tick'); });
}, 10);
setTimeout(() => { store.enterWith('later'); second.catch(() => note('caught')); }, 30);
