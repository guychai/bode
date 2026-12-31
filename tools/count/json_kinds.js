// JSON.stringify by kinds of values: ns for a call, the least of several samples. One line of JSON.
const five = (f) => ({ alpha: f(0), beta: f(1), gamma: f(2), delta: f(3), epsilon: f(4) }), list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const kinds = {
  'number': 5, 'string': 'some text', '{}': {}, '[]': [], '{a:1}': { a: 1 }, '5 small ints': five((i) => i * 7), '5 large ints': five((i) => 123456789012 * (i + 1)), '5 doubles': five((i) => i * 1.37 + 0.1), '5 long doubles': five((i) => Math.sqrt(i + 2)),
  '5 bools': five((i) => i % 2 === 0), '5 nulls': five(() => null), '5 short strings': five((i) => `ab${i}cd`), '5 strings of 40': five((i) => `${i} some text that is a bit longer, ok`.padEnd(40, 'x')), 'string of 4000': 'lorem ipsum '.repeat(333),
  'string of 4000, quotes': 'say "hi" now'.repeat(333), 'string of 4000, not latin': 'доброе утро '.repeat(333), '5 objects': five((i) => ({ x: i })), '5 lists': five((i) => [i, i + 1]), '100 ints': list(100, (i) => i * 3), '100 doubles': list(100, (i) => i / 7), '100 strings': list(100, (i) => `s${i}`),
  '100 objects': list(100, (i) => ({ id: i, name: `n${i}`, ok: true })), 'a document': { name: 'x', list: [1, 2, 3], nested: { a: true, b: null, c: 'text' } },
  'an order': { id: 7, customer: 'A. Person', items: list(20, (i) => ({ sku: `s-${i}`, price: i * 1.25, ok: i % 2 === 0 })) }, 'dates': five((i) => new Date(1e12 + i)), 'toJSON': five((i) => ({ toJSON() { return i; } })),
  'class': five((i) => new (class P { constructor() { this.x = i; this.y = 'q'; } })()), 'dictionary of 200': Object.fromEntries(list(200, (i) => [`key${i}`, i])), '1000 rows': list(1000, (i) => ({ id: i, first: `First${i}`, last: `Last${i}`, age: i % 90, mail: `p${i}@example.org`, tags: ['a', 'b'], pos: { x: i / 3, y: -i } })),
};
const out = {};
for (const k in kinds) {
  const v = kinds[k];
  let n = 1, best = Infinity, sink = 0;
  const run = () => { const at = process.hrtime.bigint(); for (let i = 0; i < n; i++) sink += JSON.stringify(v).length; return Number(process.hrtime.bigint() - at); };
  while (run() < 4e6) n *= 2;
  for (let s = 0; s < 12; s++) best = Math.min(best, run() / n);
  out[k] = [best, JSON.stringify(v).length, sink & 1][0];
}
console.log(JSON.stringify(out));
