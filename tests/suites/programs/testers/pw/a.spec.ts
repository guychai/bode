import { test, expect } from '@playwright/test'; enum K { A = 'a' }
test('needs no browser', async ({ request }) => { expect(K.A).toBe('a'); await test.step('step', async () => { expect(typeof request.get).toBe('function'); }); });
test('fails', () => { expect({ a: 1 }).toEqual({ a: 2 }); }); test.describe.parallel('p', () => { for (const i of [1, 2]) test(`p${i}`, async () => { await expect.poll(() => i).toBe(i); }); });
