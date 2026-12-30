import test from 'node:test'; import assert from 'node:assert/strict'; import m from '../src/sum.cjs';
test('adds', () => assert.equal(m.sum(1, 2), 3)); test('mocks', (t) => { t.mock.timers.enable({ apis: ['setTimeout'] }); let n = 0; setTimeout(() => n++, 100); t.mock.timers.tick(100); assert.equal(n, 1); });
