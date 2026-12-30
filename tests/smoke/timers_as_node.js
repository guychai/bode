'use strict';
// What a timer holds once it was cleared: nothing of what it would have called, but still its interval.
const assert = require('assert');

const state = (t) => [typeof t._onTimeout, t._timerArgs === undefined, t._repeat, t._destroyed, t._idleTimeout];
const gone = (repeat) => ['undefined', true, repeat, true, -1];
const once = setTimeout(() => {}, 5, 1), byNumber = setTimeout(() => {}, 5, 1), closed = setTimeout(() => {}, 5, 1), again = setInterval(() => {}, 7, 1);
clearTimeout(once);
clearTimeout(String(+byNumber));
closed.close();
clearInterval(again);
for (const [timer, repeat] of [[once, null], [byNumber, null], [closed, null], [again, 7]]) assert.deepStrictEqual(state(timer), gone(repeat));
once.refresh();
assert.strictEqual(once._destroyed, true);

// cleared by its own callback: let go of after that
let runs = 0;
const own = setInterval((arg) => {
  runs++;
  assert.strictEqual(arg, 5);
  clearInterval(own);
  assert.strictEqual(own._onTimeout, null);
}, 1, 5);
setTimeout(() => { assert.deepStrictEqual(state(own), gone(1)); assert.strictEqual(runs, 1); console.log('ok'); }, 20);
