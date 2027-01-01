// Loops over more typed arrays and lists than machine code has registers and places in memory for: what is fetched again is that of the same object.
// (Of random programs, the first three read from the memory of another one until January 2027; then some that are like them.)
'use strict';
const seeds = [3555, 9429, 21991];
for (let i = 1; i <= 400; i++) seeds.push(i * 97);
let wrong = 0;
for (const seed of seeds) {
  let x = seed * 7919 + 1; const r = (n) => { x = Math.imul(x, 1103515245) + 12345 & 0x7fffffff; return (x >>> 8) % n; };
  const T = 7 + r(4), L = 1 + r(3), names = [], decl = [], kinds = ['Uint8Array', 'Int32Array', 'Uint16Array', 'Int8Array'];
  for (let i = 0; i < T; i++) { names.push('t' + i); decl.push(`new ${kinds[r(4)]}(${20 + i}).map((_, k) => k * ${i + 3} % 97)`); }
  for (let i = 0; i < L; i++) { names.push('l' + i); decl.push(`Array.from({ length: ${9 + i} }, (_, k) => k * ${i + 5})`); }
  const V = 1 + r(7), vs = Array.from({ length: V }, (_, i) => 'a' + i), use = (n) => { let s = ''; while (n-- > 0) s += `a${r(V)} = a${r(V)} ${['+', '^', '|'][r(3)]} a${r(V)} & 1023; `; return s; };
  const at = () => ['i', 'i', 'i', '1', '(i & 3)'][r(5)], put = () => `a${r(V)}`;
  let body = ''; const allLists = () => { for (let i = 0; i < L; i++) body += `${put()} += l${i}[${at()}]; ${use(r(2))}`; };
  const passes = 1 + r(2);
  for (let p = 0; p < passes; p++) { allLists(); const order = Array.from({ length: T }, (_, i) => i); if (r(2)) for (let i = T - 1; i > 0; i--) { const j = r(i + 1); [order[i], order[j]] = [order[j], order[i]]; } for (const i of order) body += `${put()} += t${i}[${at()}]; ${use(r(3))}`; body += use(r(6)); }
  allLists(); if (r(2)) body += `s += l${r(L)}[i + 20] === undefined ? 1 : 5; `;
  body = `let s = 0, ${vs.map((v, i) => `${v} = ${i}`).join(', ')}; for (let i = 0; i < 8; i++) { ${body} s = s + ${vs.join(' + ')} | 0; ${vs.map((v) => `${v} &= 1023;`).join(' ')} } return [s, ${vs.join()}].join();`;
  const make = new Function(`return [${decl.join(', ')}]`), lists = make();
  // once with the interpreter, in a function that never gets hot
  const want = new Function(...names, `${body} // ${seed}`)(...lists), f = new Function(...names, body);
  for (let n = 0; n < 150; n++) {
    const have = f(...lists);
    if (have !== want) { wrong++; console.log(seed, n, have, 'instead of', want); break; }
  }
  // nobody wrote to them
  if (String(lists.map(String)) !== String(make().map(String))) { wrong++; console.log(seed, 'changed them'); }
  if (seed % 970 === 0 || seeds.indexOf(seed) < 3) console.log(seed, want);
}
console.log(seeds.length, 'programs', wrong, 'wrong');
