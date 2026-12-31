// run by node:test
import test from 'node:test';
import assert from 'node:assert';
import esmock from 'esmock';
test('modules', async () => {
  const m = await esmock('./user.mjs', { './dep.mjs': { default: () => 'mock', name: 'mock name' } });
  assert.deepStrictEqual(m.all(), ['mock', 'mock name', 'object']);
  const p = await esmock.p('./user.mjs', {}, { 'node:fs': { readFileSync: () => 5 } });
  assert.deepStrictEqual(p.all(), ['real default', 'real', 'number']);
  await assert.rejects(esmock('./user.mjs', { './nothing.mjs': {} }));
  assert.deepStrictEqual((await import('./user.mjs')).all(), ['real default', 'real', 'object']);
});
