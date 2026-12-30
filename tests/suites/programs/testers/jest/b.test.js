const { sum } = require('../src/sum.cjs');
test('globals', () => { expect([] instanceof Array).toBe(true); expect(Buffer.from('a') instanceof Uint8Array).toBe(true); expect(structuredClone(new Date(1))).toEqual(new Date(1)); expect(new URL('http://a/b').pathname).toBe('/b'); expect(() => sum('x')).toThrow(TypeError); });
test('spies', () => { const s = jest.spyOn(console, 'log').mockImplementation(() => {}); console.log('hidden'); expect(s).toHaveBeenCalledWith('hidden'); s.mockRestore(); jest.resetModules(); expect(require('../src/sum.cjs').sum).not.toBe(sum); });
