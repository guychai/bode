// Jobs that wait in the queue of a context stay alive when the script that queued them goes on and makes much garbage.
'use strict';
const vm = require('vm');
const garbage = 'for (let i = 0, a = []; i < 600000; i++) a[i & 1023] = { i, of: [i] };';
for (let round = 0; round < 4; round++) {
  const log = [];
  const c = vm.createContext({ log }, { microtaskMode: 'afterEvaluate' });
  vm.runInContext(`for (let i = 0; i < 50; i++) { Promise.resolve({ i }).then((x) => { log.push(x.i); }); new Promise((yes) => yes(Promise.resolve([i]))).then((x) => { log.push(x[0]); }); } ${garbage}`, c);
  const sum = log.reduce((a, b) => a + b, 0);
  if (log.length !== 100 || sum !== 2450) throw new Error(`${log.length} jobs ran, with ${sum}`);
}
console.log('ok');
