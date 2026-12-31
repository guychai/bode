// Arrays that are not filled from their start: as fast as others, and with the same elements, order and holes, whatever they are kept in.
const N = 8191;
const check = (ok, what) => { if (!ok) throw new Error(what); };
/** What an array has to say, compared with a Map of its elements. */
function same(a, want, length, what) {
  check(a.length === length, `${what}: length ${a.length}`);
  const keys = [...want.keys()].sort((x, y) => x - y);
  check(Object.keys(a).filter((k) => /^\d+$/.test(k)).join() === keys.join(), `${what}: keys`);
  for (const [k, v] of want) if (a[k] !== v) throw new Error(`${what}: element ${k}`);
  let seen = 0;
  a.forEach((v, i) => { if (want.get(i) !== v) throw new Error(`${what}: forEach ${i}`); seen++; });
  check(seen === want.size, `${what}: forEach`);
  for (const k in a) { check(/\D/.test(k) || want.has(+k), `${what}: for in`); break; }
}
const inBlocks = (put, n = N) => { for (let low = 1, high = 2; low < n; low *= 2, high *= 2) { for (let i = low; i < high; i++) put(n + i, i); for (let i = -(high - 1); i <= -low; i++) put(n + i, i); } };
const orders = {
  blocks: inBlocks,
  up: (put) => { for (let i = 0; i < N; i++) put(N + i, i); },
  down: (put) => { for (let i = 2 * N; i >= 0; i--) put(i, i); },
  'from the middle down, then up': (put) => { for (let i = N; i >= 0; i--) put(i, i); for (let i = N + 1; i <= 2 * N; i++) put(i, i); },
  strides: (put) => { for (let s = 0; s < 7; s++) for (let i = 2000 + s; i < 40000; i += 7) put(i, i); },
  scattered: (put) => { for (let i = 0; i < 3000; i++) put((i * 7919) % 1000003, i); },
  'scattered, then close': (put) => { for (let i = 0; i < 9000; i++) put((i * 7919) % 20011 + 1500, i); },
};
{ // four times as many elements take about four times as long, and not sixteen times
  const time = (make, n) => { let best = Infinity; for (let i = 0; i < 4; i++) { const a = make(n), t = performance.now(); inBlocks((i, v) => { a[i] = v; }, n); best = Math.min(best, performance.now() - t); } return best; };
  for (const [kind, make] of Object.entries({ 'length said': (n) => new Array(2 * n + 1), 'none said': () => [] })) {
    const some = time(make, 8191), many = time(make, 32767);
    check(many < some * 10 + 5, `${kind}: ${some} ms, and for four times as many ${many} ms`);
  }
}
for (const [name, order] of Object.entries(orders)) {
  for (const [kind, make] of Object.entries({ 'length said': () => new Array(2 * N + 1), 'none said': () => [], 'some before': () => [1, 2, , 4], 'said later': () => { const a = []; a.length = 50000; return a; } })) {
    const a = make(), want = new Map();
    a.forEach((v, i) => want.set(i, v));
    let length = a.length;
    order((i, v) => { a[i] = v; want.set(i, v); length = Math.max(length, i + 1); });
    same(a, want, length, `${name}, ${kind}`);
    // and what comes afterwards
    delete a[N]; want.delete(N);
    a.push('end'); want.set(length, 'end');
    same(a, want, length + 1, `${name}, ${kind}, changed`);
    a.length = N + 10;
    for (const k of want.keys()) if (k >= N + 10) want.delete(k);
    same(a, want, N + 10, `${name}, ${kind}, cut`);
  }
}

{ // names and elements of other kinds stay what they are
  const a = [];
  a.name = 'a';
  a[Symbol.for('s')] = 's';
  Object.defineProperty(a, 5000, { value: 'kept', enumerable: true });
  let got = 0;
  Object.defineProperty(a, 5001, { get() { got++; return 'got'; }, configurable: true, enumerable: true });
  for (let i = 5002; i < 9000; i++) a[i] = i;
  for (let i = 4999; i >= 0; i--) a[i] = i;
  check(a.name === 'a' && a[Symbol.for('s')] === 's' && a[5000] === 'kept' && a[5001] === 'got' && got === 1 && a[4999] === 4999 && a[8999] === 8999, 'names');
  check(Object.getOwnPropertyDescriptor(a, 5000).writable === false && Object.keys(a).at(-1) === 'name' && Object.keys(a).length === 9001, 'attributes');
  const b = [];
  b.name = 'b';
  for (let i = 6000; i >= 2000; i--) b[i] = i;
  check(b.name === 'b' && Object.keys(b)[0] === '2000' && Object.keys(b).at(-1) === 'name' && b[2000] === 2000 && !(1999 in b), 'a name');
}
{ // what a prototype has is seen through the holes, and setters there are asked
  const a = [], proto = Object.create(Array.prototype, { 3000: { set(v) { this.asked = v; }, get() { return 'above'; }, configurable: true } });
  Object.setPrototypeOf(a, proto);
  for (let i = 9000; i >= 2000; i--) a[i] = i;
  check(a.asked === 3000 && a[3000] === 'above' && !Object.hasOwn(a, 3000) && a[3001] === 3001, 'a setter above');
}
{ // arrays that take no more
  const a = [];
  for (let i = 5000; i < 5063; i++) a[i] = i;
  Object.preventExtensions(a);
  a[5063] = 1; a[4000] = 1;
  check(a.length === 5063 && !(4000 in a), 'not extensible');
  const b = new Array(6000);
  Object.defineProperty(b, 'length', { writable: false });
  b[5999] = 1; b[6000] = 1;
  check(b.length === 6000 && b[5999] === 1 && !(6000 in b), 'a fixed length');
}
{ // while something walks through it
  const a = [];
  for (let i = 5000; i < 5060; i++) a[i] = i;
  const seen = [];
  for (const k in a) { seen.push(k); if (seen.length === 3) for (let i = 4999; i > 1000; i--) a[i] = i; }
  check(seen.length === 60 && seen[0] === '5000' && seen[59] === '5059', 'for in');
}
console.log('ok');
