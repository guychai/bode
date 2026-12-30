const test = require('tape'), { sum } = require('../src/sum.cjs');
test('adds', (t) => { t.plan(2); t.equal(sum(1, 2), 3); setTimeout(() => t.pass('late'), 5); }); test('fails', (t) => { t.deepEqual({ a: 1 }, { a: 2 }); t.end(); });
