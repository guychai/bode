// A sum with an empty text is the other text itself, not a copy: whoever has one of the two and adds to it must not change the other. Many ways to have both
const out = new Map();
const see = (k, ...v) => { const t = v.join('|'), m = out.get(k) ?? out.set(k, new Map()).get(k); m.set(t, (m.get(t) ?? 0) + 1); };
const grow = (n) => { let r = ''; for (let j = 0; j < n; j++) r += 'ab'; return r; };
const f = {
  back() { let r = ''; for (let j = 0; j < 20; j++) r += 'x' + (j & 1); const t = r + ''; r += 'R'; const u = r + ''; let v = u; v += 'V'; r += 'S'; return [t, u, v, r]; },
  front() { let r = ''; for (let j = 0; j < 20; j++) r += 'x'; let t = '' + r; t += 'T'; r += 'R'; t += 'U'; return [t, r]; },
  shared(i) { let a = '', b = 'q' + (i & 3); const add = () => { a += b; b += 'z'; }; add(); add(); add(); return [a, b]; },
  grown() { let a = '', b = ''; const g = () => { for (let j = 0; j < 30; j++) b += 'k'; a += b; b += 'z'; a += 'y'; }; g(); return [a, b]; },
  apart() { let a = '', b = ''; const put = (s) => { b += s; }, take = () => { a += b; }; put('long enough to be no short text'); put('x'); take(); put('y'); put('z'); return [a, b]; },
  written() { let a = '', b = ''; const put = (s) => { b = b + s; }, take = () => { a = a + b; }; put('long enough to be no short text'); put('x'); take(); put('y'); take(); put('z'); return [a, b]; },
  nothing(i) { let a = '', b = ''; const e = i & 1 ? '' : grow(0), put = (s) => { a += s; }, take = () => { b += a; }; for (let j = 0; j < 9; j++) { put('some'); put(e); } take(); put(e); put('!'); take(); put('?'); return [a, b]; },
  outer() { let r = ''; const get = () => r + '', put = (x) => { r += x; }, s = []; for (let j = 0; j < 6; j++) { put('longer piece of text ' + j); s.push(get()); } put('!'); return s.map((x) => x.length + x.slice(-3)).concat(r); },
  given() { let r = ''; const put = (x) => r += x; put('something of some length'); const a = put(''), b = put('1'), c = put(''); put('2'); put('3'); return [a, b, c, r]; },
  property() { const o = { s: '' }; for (let j = 0; j < 25; j++) o.s += 'pp'; const t = o.s + ''; o.s += 'Q'; let u = '' + t; u += 'W'; return [t, o.s, u]; },
  unknown(i) { let r = grow(20); const e = i & 1 ? '' : grow(0); let t = r + e; t += '1'; let u = e + r; u += '2'; r += '3'; return [r, t, u]; },
  template() { let r = grow(18); const t = `${r}`; r += 'x'; const u = `${''}${r}${''}`; r += 'y'; let w = u; w += 'w'; return [t, u, r, w]; },
  element() { const l = [grow(17)]; let t = l[0] + ''; l[0] += 'A'; t += 'B'; l[0] += 'C'; return [l[0], t]; },
  generator() { let r = ''; function* g() { for (let j = 0; j < 5; j++) { r += 'gggggggggg'; yield r + ''; } } const s = [...g()]; r += '.'; return s.map((x) => x.length).concat(r); },
  made() { const mk = () => { let r = ''; for (let j = 0; j < 20; j++) r += 'mm'; return r + ''; }; let a = mk(), b = a; a += '1'; b += '2'; const c = a + ''; a += '3'; return [a, b, c]; },
  cases() { let r = grow(3); const l = r.toLowerCase(); r += 'X'; let m = l; m += 'M'; return [r, l, m, r.toLowerCase(), l.toUpperCase()]; },
  itself() { let r = grow(12); const a = r.slice(0), b = r.trim(), c = String(r), d = r.concat(''), e = r.replace('?', '!'), g = r.padEnd(3); r += '1'; let h = a; h += '2'; r += '3'; return [r, a, b, c, d, e, g, h]; },
};
for (let i = 0; i < 4000; i++) for (const k in f) see(k, ...f[k](i));
for (const [k, m] of out) for (const [t, n] of [...m].sort()) console.log(k, n, t);
