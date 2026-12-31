// Flags: --expose-gc
'use strict';
// A thread of the pool that calls JavaScript 30,000 times and waits for each answer. All buffers are over the same few bytes of its stack; the second time they
// claim to be 1 GB long, as those of ref-napi are.
const addon = require('./build/binding.node');
const both = addon.addresses(), pong = both.subarray(0, 8), end = both.subarray(8);
function play(large, done) {
  let left = 30000, seen, wrong = 0;
  globalThis.played = (n) => { console.log(n, left, seen, wrong); done?.(); };
  addon.start((answer, asked) => {
    if (large) { answer = Buffer.from(answer.buffer, answer.byteOffset, 8); asked = Buffer.from(asked.buffer, asked.byteOffset, 8); }
    seen = Buffer.from(asked).length;
    if (answer.length !== 8 || !(answer.buffer instanceof ArrayBuffer)) wrong++;
    (--left > 0 ? pong : end).copy(answer);
  }, large);
}
play(false, () => play(true));

const over = addon.over();
console.log('empty', addon.empty(), addon.there(over), addon.there(over.buffer), addon.there(Buffer.from(over.buffer, 0, 0)), over.length, over.buffer.byteLength);
if (global.gc) {
  global.gc();
  setImmediate(() => { global.gc(); setImmediate(() => console.log('ended', addon.ends())); });
}
