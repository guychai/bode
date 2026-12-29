'use strict';
// Contexts come and go, and the same scripts run in all of them: what one remembers of its strings, numbers and global names must not
// be taken for that of the next one, which may get its number.
const assert = require('assert'), vm = require('vm');
require('v8').setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');
const often = (f) => new vm.Script(`(() => { const f = ${f}; let r; for (let i = 0; i < 20; i++) r = f(); return r; })()`);
const texts = often("() => ['abc'.padStart(5), 'abc'.at(-1), (1.5).toFixed(2), 10n.toString(2), 'abc'.mine, true.mine].join()");
const names = often('() => [typeof first, first, second].join()');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** One context after the other, each gone before the next. */
async function each(make, check) {
  for (let k = 0; k < 40; k++) {
    (() => { const c = vm.createContext({}); make(c, k); check(c, k); })();
    await wait(0);
    gc();
    await wait(1);
  }
}
(async () => {
  await each(() => {}, (c, k) => assert.strictEqual(texts.runInContext(c), '  abc,c,1.50,1010,,', `texts ${k}`));
  await each((c, k) => vm.runInContext(k & 1 ? 'let first = 1; let second = 2;' : 'let second = 2; let first = 1;', c),
    (c, k) => assert.strictEqual(names.runInContext(c), 'number,1,2', `names ${k}`));
  await each((c, k) => vm.runInContext(`String.prototype.mine = ${k}; Boolean.prototype.mine = -${k}`, c),
    (c, k) => assert.strictEqual(texts.runInContext(c), `  abc,c,1.50,1010,${k},${-k}`, `own ${k}`));
  console.log('ok');
})();
