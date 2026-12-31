// The functions of arrays with small callbacks: what they give, in which order they ask, and what they do when all changes under them
const list = Array.from({ length: 200 }, (_, i) => ({ id: i, author: { id: i % 9 } }));
const hot = (f, n = 400) => { let r; for (let i = 0; i < n; i++) r = f(); return r; };
const show = (name, v) => console.log(name, typeof v === 'object' ? JSON.stringify(v) : v);
const ids = (l) => l.map((p) => p.id).join();
show('filter', ids(hot(() => list.filter((p) => p.author.id === 3))));
show('map', hot(() => list.map((p) => p.id)).length);
show('some', hot(() => list.some((p) => p.id === 150)) + ' ' + hot(() => list.some((p) => p.id === 300)));
show('every', hot(() => list.every((p) => p.id !== 150)) + ' ' + hot(() => list.every((p) => p.id !== 300)));
show('find', hot(() => list.find((p) => p.id === 150)).id + ' ' + hot(() => list.find((p) => p.id === 300)));
show('findIndex', hot(() => list.findIndex((p) => p.id === 150)) + ' ' + hot(() => list.findIndex((p) => p.id === 300)));
show('findLast', hot(() => list.findLast((p) => p.id < 150)).id);
show('reduce', hot(() => list.reduce((a, p) => a + p.id, 0)) + ' ' + hot(() => list.map((p) => p.id).reduce((a, b) => a + b)));
show('reduceRight', hot(() => list.reduceRight((a, p) => a + p.id, '')).length + ' ' + hot(() => list.map((p) => p.id).reduceRight((a, b) => a - b)));
show('forEach', hot(() => { let s = 0; list.forEach((p, i) => { s += p.id * i; }); return s; }));

// comparisons with a constant, for values of all kinds
const values = [0, -0, 1, -1, 3, 3.5, NaN, Infinity, -Infinity, 2 ** 31, 2 ** 32, 2 ** 53, 5e-324, '3', '', undefined, null, true, false, 3n, {}, , ].map((x) => ({ x }));
const tests = { three: (p) => p.x === 3, not: (p) => p.x !== 3, zero: (p) => p.x === 0, minus: (p) => p.x === -0, half: (p) => p.x === 3.5, nan: (p) => p.x === NaN, inf: (p) => p.x === Infinity, less: (p) => p.x === -1, big: (p) => p.x === 2147483648, wide: (p) => p.x === 4294967296,
  far: (p) => p.x === 9007199254740992, small: (p) => p.x === 5e-324, loose: (p) => p.x == 3, turned: (p) => 3 === p.x, isnt: (p) => 3.5 !== p.x };
const say = (v) => Object.is(v, -0) ? '-0' : typeof v === 'string' ? `'${v}'` : typeof v === 'bigint' ? v + 'n' : String(v);
for (const name in tests) console.log(name, hot(() => values.filter(tests[name]), 300).map((p) => say(p.x)).join(' '));
let place = 0; const cell = { get v() { return values[place++ % values.length]?.x; } }; let hits = 0; for (let i = 0; i < 2100; i++) if (cell.v === 3) hits++; console.log('from a getter', hits);

// without a value to begin with
const reduce = (l, f) => { try { return l.reduce(f); } catch (e) { return e.message; } }, right = (l, f) => { try { return l.reduceRight(f); } catch (e) { return e.message; } };
for (const l of [[], [,], [, ,], [1], [, 1], [1, ,], [1, 2, 3], [, 1, , 2, , 3, ,], ['a', 'b', 'c'], [undefined, 1], [1, undefined], [[1], [2]], [1.5, 2, 'x', null]]) {
  const log = [], f = (a, b, i, all) => { if (all !== l) throw new Error('other list'); return `${a}${b}${i}`; };
  show(JSON.stringify(l), hot(() => reduce(l, f), 100) + ' ' + hot(() => right(l, f), 100));
}
{ const l = [1, 2, 3]; const seen = []; l.reduce(function (a, b, i, all) { seen.push(arguments.length, a, b, i, all === l, this === undefined || this === globalThis); return a + b; }); l.reduceRight((a, b, i) => { seen.push(a, b, i); return a + b; }); show('arguments', seen); }

// arrays that change in the callback
const change = (name, f) => { for (let i = 0; i < 60; i++) f(); show(name, f()); };
change('grows', () => { const l = [1, 2, 3], s = []; l.reduce((a, b) => { l.push(9); s.push(b); return b; }); l.length = 3; l.filter((x) => { l.push(x); s.push(x); return 1; }); return s; });
change('shrinks', () => { const l = [1, 2, 3, 4, 5, 6], s = []; l.reduce((a, b) => { l.pop(); s.push(b); return b; }); l.reduceRight((a, b) => { l.length = 1; s.push(b); return b; }); return s; });
change('shift', () => { const l = [1, 2, 3, 4, 5, 6], s = []; l.some((x) => { l.shift(); s.push(x); return false; }); return s; });
change('sparse', () => { const l = [1, 2, 3, 4, 5, 6], s = []; l.every((x, i) => { if (i === 1) l[100000] = 1; if (i === 2) delete l[4]; s.push(x); return true; }); return s; });
change('getter', () => { const l = [1, 2, 3, 4], s = []; l.reduce((a, b, i) => { if (i === 1) Object.defineProperty(l, 2, { get() { return 'got'; } }); s.push(b); return b; }); return s; });
change('prototype', () => { const l = [1, , 3], s = []; try { l.forEach((x, i) => { Array.prototype[1] = 'below'; s.push(x); }); } finally { delete Array.prototype[1]; } return s; });
change('other list', () => { let l = [1, 2, 3]; const s = []; l.filter((x) => { l = { length: 1 }; s.push(x); return true; }).forEach((x) => s.push(x)); return s; });

// callbacks of many kinds at one place
const each = [(p) => p.id === 3, (p) => p.id > 197, function (p) { return this.k === p.id; }, Boolean, (p, i) => i === 5, (p, i, l) => l.length === i + 1, () => false];
{ const s = []; for (let i = 0; i < 700; i++) { const r = list.filter(each[i % 7], { k: 8 }); if (i >= 693) s.push(r.length + ':' + (r[0]?.id ?? '')); } show('kinds', s); }

// what a stack trace shows of them, and that a callback can throw out of the loop
const names = (e) => e.stack.split('\n').slice(1, 4).map((l) => l.trim().replace(/\(.*[/\\]/, '(').replace(/at .*[/\\]/, 'at ')).join(' < ');
for (const [name, f] of Object.entries({
  reduce: () => [1, 2].reduce((a, b) => { throw new Error('x'); }), reduceInit: () => [1, 2].reduce((a, b) => { throw new Error('x'); }, 0), right: () => [1, 2].reduceRight((a, b) => { throw new Error('x'); }),
  named: () => [1, 2].reduce(function cb(a, b) { throw new Error('x'); }), filter: () => [1, 2].filter((a) => { throw new Error('x'); }), nested: () => [1, 2].reduce((a) => [3, 4].reduce((b) => { throw new Error('x'); })),
})) { let r; for (let i = 0; i < 300; i++) { try { f(); } catch (e) { if (i === 0 || i === 299) { const t = names(e); if (t !== r) console.log(name, r = t); } } } }
{ let c; function cb(a, b) { c = cb.caller; return a; } [1, 2].reduce(cb); console.log('caller', c === null || typeof c); }
{ const deep = (n) => n === 0 ? 0 : [1, 2].reduce(() => deep(n - 1)); console.log('deep', deep(500)); let d = 0; const over = () => { d++; [1, 2].reduce(over); }; try { over(); } catch (e) { console.log(e.name, d > 1000); } }
