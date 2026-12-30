import test from 'ava'; import m from '../src/sum.cjs';
test('adds', (t) => { t.is(m.sum(1, 2), 3); t.deepEqual({ a: [1] }, { a: [1] }); });
test('throws', (t) => { const e = t.throws(() => m.sum('x'), { instanceOf: TypeError }); t.is(e.message, 'no number: x'); });
test('snapshot', (t) => { t.snapshot({ a: new Map([[1, new Set([2])]]), d: new Date(0) }); });
test('fails', (t) => { t.deepEqual({ a: 1, b: [1, 2] }, { a: 1, b: [1, 3] }); });
test.serial('later', async (t) => { await new Promise((r) => setTimeout(r, 5)); t.log('a log'); t.pass(); });
test.todo('one day'); test.skip('not now', (t) => t.fail());
