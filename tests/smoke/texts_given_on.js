// A text that grows in a variable of several functions is given on in many ways: loops that copy their variables, throws, patterns, defaults, fields. What was given stays as it was
let bad = 0;
const f = (n) => { const kept = []; for (let c = 'long enough to be no short text ', k = 0; k < n; k++) { kept.push(() => c); c += 'u'; c += 'v'; } return kept.map((g) => g().length).join(); };
const g = (n) => { const kept = []; for (let c = 'long enough to be no short text ', k = 0; k < n; k++, c += 'w') { kept.push(() => c); c += 'u'; if (k & 1) continue; c += 'v'; } return kept.map((g) => g().length).join(); };
const h = (n) => { const kept = []; for (let c = '', k = 0; k < n; k++, c += 'w') { const add = (s) => { c += s; }; add('some text of its own'); kept.push(() => c); add('x'); } return kept.map((g) => g().length).join(); };
const gen = function* (n) { let r = 'some text of its own'; const add = (s) => { r += s; }; for (let i = 0; i < n; i++) { add('x'); yield r; add('y'); } };
const thrown = (n) => { let r = 'some text of its own', out = []; const add = (s) => { r += s; }; for (let i = 0; i < n; i++) { add('x'); try { throw r; } catch (e) { add('y'); out.push(e.length); } } return out.join(); };
const destr = (n) => { let r = 'some text of its own', q = ''; const add = (s) => { r += s; }, get = () => { [q] = [r]; ({ r: q } = { r }); }; const out = []; for (let i = 0; i < n; i++) { add('x'); get(); add('y'); out.push(q.length); } return out.join(); };
const dflt = (n) => { let r = 'some text of its own'; const add = (s) => { r += s; }, get = (v = r) => { add('y'); return v; }; const out = []; for (let i = 0; i < n; i++) { add('x'); out.push(get().length); } return out.join(); };
const cls = (n) => { let r = 'some text of its own'; const add = (s) => { r += s; }; const out = []; for (let i = 0; i < n; i++) { add('x'); const o = new (class { f = r; static s = r; }) (); add('y'); out.push(o.f.length); } return out.join(); };
const tern = (n) => { let r = 'some text of its own', q = ''; const add = (s) => { r += s; }; const set = (i) => { q = i & 1 ? r : r || 'x'; }; const out = []; for (let i = 0; i < n; i++) { add('x'); set(i); add('y'); out.push(q.length); } return out.join(); };
const last = (n) => { let r = 'some text of its own', q = ''; const add = (s) => { r += s; }, both = (s) => { q = r += s; }, two = (s) => { r = q = r + s; }; const out = []; for (let i = 0; i < n; i++) { both('x'); add('y'); out.push(q.length); two('z'); add('1'); out.push(q.length); } return out.join(); };
const T = { f, g, h, gen: (n) => [...gen(n)].map((t) => t.length).join(), thrown, destr, dflt, cls, tern, last }, first = {};
for (const k in T) first[k] = T[k](12);
for (const k in T) console.log(k, first[k]);
for (let i = 0; i < 600; i++) for (const k in T) { const t = T[k](12); if (t !== first[k]) { bad++; if (bad < 9) console.log('WRONG', k, i, t); } }
console.log(bad);
