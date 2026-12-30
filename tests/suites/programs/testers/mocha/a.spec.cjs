const assert = require('assert'), sinon = require('sinon'), { sum } = require('../src/sum.cjs');
describe('sum', function () {
  before(() => console.log('before')); afterEach(function () { console.log('after', this.currentTest.title); });
  it('adds', () => assert.equal(sum(1, 2), 3));
  it('fails', () => assert.deepStrictEqual({ a: [1, 2], b: 'x' }, { a: [1, 3], b: 'y' }));
  it('is late', function (done) { this.timeout(30); setTimeout(done, 200); });
  it('has a clock', () => { const c = sinon.useFakeTimers(); let n = 0; setInterval(() => n++, 100); c.tick(1000); c.restore(); assert.equal(n, 10); });
  it('throws later', (done) => { setTimeout(() => { throw new Error('in a timer'); }, 1); setTimeout(done, 20); });
  it.skip('is skipped', () => {}); it('waits');
});
