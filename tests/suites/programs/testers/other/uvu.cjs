const { test } = require('uvu'), assert = require('uvu/assert'), { sum } = require('../src/sum.cjs');
test('adds', () => assert.is(sum(1, 2), 3)); test('fails', () => assert.equal({ a: 1 }, { a: 2 })); test.run();
