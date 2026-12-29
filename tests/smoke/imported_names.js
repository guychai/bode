// Names of other modules, which machine code reads where the other module has them: before they have a value, after they got
// another one, and when many modules came and went.
'use strict';
const assert = require('assert');

(async () => {
  const { run } = await import('./modules/imports/importer.mjs');
  const n = 3000;
  assert.deepStrictEqual(run(n), [300, 1500, { a: 1000, b: 1000, none: 1000 }, 0, 2 * n,
    'text', '1.5', 'undefined', '12', 'null', '0', '7',
    (n - 1) * 3 + 1, (n - 1) * 3 - 1, -1, 0, n, 633535, n * 8, n]);

  let sum = 0;
  for (let i = 0; i < 40; i++) {
    const from = `data:text/javascript,export let v = ${i}; export const more = () => { v += 1; }; export const list = [${i}]; // ${i}`;
    const m = await import(`data:text/javascript,import { v, more, list } from ${encodeURIComponent(JSON.stringify(from))}; export const go = (n) => { let r = 0; for (let i = 0; i < n; i++) { r += v + list[0]; if (i % 100 === 0) more(); } return r; };`);
    sum += m.go(400);
    if (i % 10 === 0) globalThis.gc?.();
  }
  assert.strictEqual(sum, 663840);
  console.log('ok');
})();
