import { expect } from 'chai'; import m from '../src/sum.cjs';
describe('esm', () => { it('works', async () => { expect(m.sum(2)).to.equal(2); expect(() => m.sum('1')).to.throw(TypeError, /no number/); }); it('fails', () => expect([1, { a: 2 }]).to.deep.equal([1, { a: 3 }])); });
