// Names looked for in objects without a prototype, as tables of listeners are: few properties and many, taken away and put back, getters, symbols, indexes and names like them
const get = (o, k) => o[k], has = (o, k) => k in o, put = (o, k, v) => { o[k] = v; }, noted = (list) => { let h = 7; for (const x of list) { const t = typeof x === 'function' ? 'f' + x.name : String(x); for (let i = 0; i < t.length; i++) h = (Math.imul(h, 31) + t.charCodeAt(i)) | 0; } return h >>> 0; };
const names = ['close', 'finish', 'data', 'end', 'error', '7', '07', '-0', '1.5', '', 'length', '__proto__', 'constructor', 'toString', '\u00e9', '4294967295', '4294967294', 'a'.repeat(40)];
const joined = names.map((n) => (n + '.').slice(0, -1)); // (the same texts, but not the strings that names are made of)
const symbols = [Symbol('one'), Symbol.iterator, Symbol.for('two')];
let x = 5; const rnd = (n) => (x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff) % n;
const objects = [];
for (let i = 0; i < 60; i++) {
  const o = i % 3 === 0 ? { __proto__: null } : i % 3 === 1 ? Object.create(null) : Object.create(i % 2 ? { __proto__: null, end: 'inherited', data: 1 } : { finish: 'inherited' });
  for (let j = rnd(30); j > 0; j--) { const k = rnd(4) === 0 ? 'k' + rnd(40) : rnd(9) === 0 ? symbols[rnd(3)] : names[rnd(names.length)]; if (rnd(5) === 0) delete o[k]; else if (rnd(12) === 0) Object.defineProperty(o, k, { get() { return 'got ' + String(k).slice(0, 5) + (this === o); }, configurable: true }); else if (k !== '__proto__' || i % 3 !== 2) try { o[k] = j; } catch {} }
  objects.push(o);
}
const round = () => { const r = []; for (const o of objects) for (const k of [...names, ...joined, ...symbols, 'k3', 'k17', 7, 0, -0]) { const v = get(o, k); r.push(typeof v === 'object' ? typeof v : v, has(o, k)); } return r; };
const first = noted(round()); let same = true; for (let i = 0; i < 20; i++) same = same && noted(round()) === first;
console.log(first, same);
// what changes while it is hot
{
  const o = { __proto__: null }, r = [];
  for (let i = 0; i < 4000; i++) {
    const k = names[i % 5];
    if (i % 7 === 0) put(o, k, i); if (i % 11 === 0) delete o[k]; if (i === 2000) Object.setPrototypeOf(o, { error: 'below' }); if (i === 3000) Object.setPrototypeOf(o, null); if (i === 3500) Object.freeze(o);
    if (i === 2500) Object.defineProperty(o, 'close', { get: () => 'made', configurable: true });
    r.push(get(o, k), has(o, k), get(o, joined[i % 5]));
  }
  console.log(noted(r));
}
// exactly as many as are looked through one after the other, and one more
for (const n of [1, 2, 3, 4, 23, 24, 25, 26]) { const o = { __proto__: null }; for (let i = 0; i < n; i++) o['n' + i] = i; let s = 0; for (let j = 0; j < 100; j++) for (let i = 0; i < n + 2; i++) { const v = get(o, 'n' + i); if (v === undefined) s += 1000; else s += v; } console.log(n, s); }
// events
{
  const E = require('events'), e = new E(), log = []; for (const n of names) { e.on(n, (v) => log.push(n + v)); if (n.length < 4) e.once(n, () => log.push('once ' + n)); }
  for (let i = 0; i < 300; i++) for (const n of joined) if (n !== 'error' || i < 5) e.emit(n, i); console.log(log.length, noted(log), e.eventNames().length);
}
