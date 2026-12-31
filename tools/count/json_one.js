// One kind of json_kinds.js over and over for a second, for the sampler.
const five = (f) => ({ alpha: f(0), beta: f(1), gamma: f(2), delta: f(3), epsilon: f(4) }), list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const v = { empty: {}, number: 5, nulls: five(() => null), strings: five((i) => `ab${i}cd`), ints: list(100, (i) => i * 3), doubles: list(100, (i) => i / 7), dictionary: Object.fromEntries(list(200, (i) => [`key${i}`, i])), tojson: five((i) => ({ toJSON() { return i; } })), texts: list(100, (i) => `s${i}`) }[process.argv[2]];
let s = 0; const end = Date.now() + 1500; while (Date.now() < end) for (let i = 0; i < 1000; i++) s += JSON.stringify(v).length;
console.log(s > 0);
