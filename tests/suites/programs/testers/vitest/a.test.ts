import { describe, expect, it, vi, beforeEach } from 'vitest'; import { sum, Kind, load } from '../src/sum'; import os from 'node:os';
vi.mock('node:os', async (original) => ({ default: { ...(await original<any>()).default, hostname: () => 'mocked' } }));
beforeEach(() => { vi.useRealTimers(); });
describe('sum', () => {
  it.each([[1, 2, 3], [2, 2, 4]])('%i + %i', (a, b, c) => { expect(sum(a, b)).toBe(c); });
  it('mocks', () => { expect(os.hostname()).toBe('mocked'); vi.useFakeTimers(); const f = vi.fn(); setTimeout(f, 1000); vi.advanceTimersByTime(1000); expect(f).toHaveBeenCalledOnce(); });
  it('imports', async () => { expect(await load()).toBe(3); expect(Kind.B).toBe('b'); expect(import.meta.env.MODE).toBe('test'); });
  it('fails', () => { expect({ a: 1, b: { c: [1, 2, 3] } }).toEqual({ a: 1, b: { c: [1, 4, 3] } }); });
  it('throws', () => { sum('x' as any); });
  it('snapshots', () => { expect({ a: [1, new Map([['x', 1]])] }).toMatchInlineSnapshot(`
    {
      "a": [
        1,
        Map {
          "x" => 1,
        },
      ],
    }
  `); });
  it.concurrent('c1', async () => { await new Promise((r) => setTimeout(r, 5)); }); it.concurrent('c2', async () => {}); it.todo('later'); it.fails('is to fail', () => { expect(1).toBe(2); });
});
