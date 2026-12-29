// Promises that are rejected and handled in the same turn: nothing of them is kept until the turn is over, but they count for the numbers in warnings.
'use strict';
const assert = require('assert');

const seen = [];
process.on('unhandledRejection', (reason, promise) => { seen.push(reason); if (reason === 'late') setImmediate(() => promise.catch(() => {})); });
process.on('rejectionHandled', () => seen.push('handled'));
process.on('warning', (w) => seen.push(w.name));

(async () => {
  let caught = 0;
  for (let i = 0; i < 1000; i++) { try { await Promise.reject(i); } catch (e) { caught += e; } }
  assert.strictEqual(caught, 499500);
  // handled in another order, and with others in between that nobody handles
  const some = Array.from({ length: 200 }, (_, i) => Promise.reject(i));
  Promise.reject('alone');
  for (let i = 0; i < 200; i += 2) some[i].catch(() => {});
  for (let i = 199; i > 0; i -= 2) some[i].catch(() => {});
  Promise.reject('late');
  await new Promise((done) => setTimeout(done, 20));
  assert.deepStrictEqual(seen, ['alone', 'late', 'handled']);

  // memory: many in one turn
  const before = process.memoryUsage().rss;
  for (let i = 0; i < 300000; i++) { try { await Promise.reject(null); } catch { caught++; } }
  const more = (process.memoryUsage().rss - before) / 1048576;
  assert(more < 80, `${Math.round(more)} MB more`);
})();
