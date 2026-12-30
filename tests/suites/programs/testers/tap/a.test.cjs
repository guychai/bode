const t = require('tap'), { sum } = require('../src/sum.cjs');
t.test('adds', (t) => { t.equal(sum(1, 2), 3); t.end(); });
t.test('sub', async (t) => { t.throws(() => sum('x'), { message: 'no number: x' }); await t.test('inner', async (t) => t.match({ a: 'hello' }, { a: /ell/ })); });
t.test('fails', (t) => { t.same({ a: 1 }, { a: 2 }); t.end(); });
const m = t.mockRequire('../src/sum.cjs', {}); t.ok(m.sum);
