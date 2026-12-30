import { sum, Kind, load } from '../src/sum';
jest.mock('os', () => ({ ...jest.requireActual('os'), hostname: () => 'mocked' }));
import * as os from 'os';
describe('sum', () => {
  test.each([[1, 2, 3], [2, 2, 4]])('%i + %i', (a, b, c) => { expect(sum(a, b)).toBe(c); });
  test('mocks', () => { expect(os.hostname()).toBe('mocked'); const f = jest.fn((x) => x * 2); f(2); f(3); expect(f).toHaveBeenCalledTimes(2); expect(f.mock.results.map((r) => r.value)).toEqual([4, 6]); });
  test('timers', () => { jest.useFakeTimers(); const f = jest.fn(); setTimeout(f, 1000); jest.advanceTimersByTime(1000); expect(f).toHaveBeenCalled(); jest.useRealTimers(); });
  test('import()', async () => { await expect(load()).resolves.toBe(3); expect(Kind.B).toBe('b'); });
  test('snapshot', () => { expect({ a: [1, new Map([['x', Symbol('s')]])], e: new Error('m'), f() {} }).toMatchSnapshot(); expect([1, 2]).toMatchInlineSnapshot(`
[
  1,
  2,
]
`); });
  test('fails', () => { expect({ a: 1, b: { c: [1, 2, 3] } }).toEqual({ a: 1, b: { c: [1, 4, 3] } }); });
  test('throws', () => { sum('x' as any); });
});
