// What an import may return for several results: any iterable, texts too, of the right length. The errors are those of Node.
'use strict';
const module_ = new WebAssembly.Module(Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 9, 2, 0x60, 0, 2, 0x7f, 0x7f, 0x60, 0, 0, 2, 7, 1, 1, 0x6d, 1, 0x66, 0, 0, 3, 2, 1, 1, 7, 5, 1, 1, 0x72, 0, 1, 10, 8, 1, 6, 0, 0x10, 0, 0x1a, 0x1a, 0x0b]));
const values = { number: 1, undefined, null: null, object: {}, two: [1, 2], text: '12', short: [1], long: [1, 2, 3], generator: (function* () { yield 1; yield '2'; })(), broken: { [Symbol.iterator]: 3 }, bigint: 5n, set: new Set([1, 2]) };
for (const [name, value] of Object.entries(values)) {
  const { r } = new WebAssembly.Instance(module_, { m: { f: () => value } }).exports;
  try { r(); console.log(name, 'taken'); } catch (e) { console.log(name, String(e)); }
}
