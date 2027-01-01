'use strict';
// Loops that an addon makes for itself, and processes that it starts. Nothing of the program runs while such a loop does.
const addon = require('./build/binding.node');
const { writeSync } = require('fs');
const say = (text) => writeSync(1, `${text}\n`);
const { Worker, isMainThread } = require('worker_threads');

setTimeout(() => say('a timer of the program'), 0);
addon.timers();
say('timers are over');
setTimeout(() => {
  addon.processes();
  say('processes are over');
  addon.later();
  process.on('exit', () => say('exit'));
  if (isMainThread) process.on('beforeExit', () => { if (!globalThis.again) { globalThis.again = true; new Worker(__filename); } });
}, 20);
