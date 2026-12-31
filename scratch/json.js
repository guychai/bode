// Prints ns of CPU per call for stringify and parse of small and large things, apart.
const doc = { name: 'x', list: [1, 2, 3], nested: { a: true, b: null, c: 'text' } }, two = { a: 1, b: 'two' }, flat = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };
const own = { a: 1, b: 'x', c: true, d: 4, e: 'text' }; delete own.a; own.a = 1; // a shape of its own
const dict = {}; for (let i = 0; i < 300; i++) dict['key' + i * 7919 % 100003] = i % 3 ? i : 'v' + i;
const many = Array.from({ length: 100 }, (_, i) => ({ id: i, name: 'n' + i, ok: i % 2 === 0 }));
const T = Object.fromEntries(Object.entries({ doc, two, flat, own, dict, many }).map(([k, v]) => [k, JSON.stringify(v)]));
let keep;
const benches = {
  'round doc': (n) => { for (let i = 0; i < n; i++) keep = JSON.parse(JSON.stringify(doc)); },
  'str doc': (n) => { for (let i = 0; i < n; i++) keep = JSON.stringify(doc); },
  'str two': (n) => { for (let i = 0; i < n; i++) keep = JSON.stringify(two); },
  'str flat': (n) => { for (let i = 0; i < n; i++) keep = JSON.stringify(flat); },
  'str own': (n) => { for (let i = 0; i < n; i++) keep = JSON.stringify(own); },
  'str doc,2': (n) => { for (let i = 0; i < n; i++) keep = JSON.stringify(doc, null, 2); },
  'str dict': (n) => { for (let i = 0; i < n; i++) keep = JSON.stringify(dict); },
  'str many': (n) => { for (let i = 0; i < n; i++) keep = JSON.stringify(many); },
  'parse doc': (n) => { for (let i = 0; i < n; i++) keep = JSON.parse(T.doc); },
  'parse two': (n) => { for (let i = 0; i < n; i++) keep = JSON.parse(T.two); },
  'parse flat': (n) => { for (let i = 0; i < n; i++) keep = JSON.parse(T.flat); },
  'parse dict': (n) => { for (let i = 0; i < n; i++) keep = JSON.parse(T.dict); },
  'parse many': (n) => { for (let i = 0; i < n; i++) keep = JSON.parse(T.many); },
};
const cpu = () => { const u = process.cpuUsage(); return u.user + u.system; }, out = {};
for (const [name, f] of Object.entries(benches)) {
  let n = 64, t;
  for (;;) { t = cpu(); f(n); t = cpu() - t; if (t > 15000) break; n *= 2; }
  let best = Infinity;
  for (let i = 0; i < 8; i++) { t = cpu(); f(n); best = Math.min(best, cpu() - t); }
  out[name] = +(best * 1000 / n).toFixed(1);
}
console.log(JSON.stringify(out));
