// for…in over objects whose prototypes have enumerable names, as those of old classes do, often enough that the names are kept: what changes on the way up has to show at once
const names = (o) => { let t = ''; for (const k in o) t += k + ' '; return t; };
const own = (o) => { let t = ''; for (const k in o) if (Object.prototype.hasOwnProperty.call(o, k)) t += k + ' '; return t; };
const told = [];
let last = '';
const tell = (what, t) => { t = `${what}: ${t}`; if (t !== last) told.push(t); last = t; };
const often = (what, make, f = names, n = 400) => { for (let i = 0; i < n; i++) tell(what, f(make(i))); };

function Old(a) { this.a = a; this.b = 2; }
Old.prototype.one = function() {};
Old.prototype.two = function() {};
function Sub(a) { Old.call(this, a); this.one = 1; }
Sub.prototype = Object.create(Old.prototype);
Sub.prototype.constructor = Sub;
Sub.prototype.three = 3;
const kept = [new Old(1), new Old(2)], subs = [new Sub(1), new Sub(2)];
often('old', (i) => kept[i & 1]);
often('new', (i) => new Old(i));
often('own', (i) => kept[i & 1], own);
often('sub', (i) => subs[i & 1]);
// a name comes, is hidden, shows again and goes, at the first and the second place above
Old.prototype.late = 1;
often('late', (i) => subs[i & 1]);
often('late old', (i) => kept[i & 1]);
Object.defineProperty(Old.prototype, 'two', { enumerable: false });
often('hidden', (i) => subs[i & 1]);
Object.defineProperty(Sub.prototype, 'late', { value: 1, enumerable: false, configurable: true });
often('shadowed', (i) => subs[i & 1]);
delete Sub.prototype.late;
often('no longer', (i) => subs[i & 1]);
delete Old.prototype.late;
often('gone', (i) => subs[i & 1]);
Object.setPrototypeOf(Sub.prototype, { other: 1, 3: 1, 1: 1 });
often('other', (i) => subs[i & 1]);
Object.setPrototypeOf(Sub.prototype, null);
often('none', (i) => subs[i & 1]);
Object.setPrototypeOf(Sub.prototype, Old.prototype);
often('again', (i) => subs[i & 1]);
Object.prototype.all = 1;
often('all', (i) => subs[i & 1]);
often('all, plain', (i) => ({ x: i, y: 1 }));
often('all, list', (i) => [i, 1]);
delete Object.prototype.all;
often('not all', (i) => subs[i & 1]);
often('not all, plain', (i) => ({ x: i, y: 1 }));

// a class whose names nobody saw gets one that shows, and loses it: the same shape has both kinds of lists
class New { constructor() { this.a = 1; } m() {} }
const news = [new New(), new New()];
often('hidden methods', (i) => news[i & 1]);
New.prototype.shown = 1;
often('shown', (i) => news[i & 1]);
delete New.prototype.shown;
often('hidden again', (i) => news[i & 1]);

// what goes or comes while the loop runs
const during = (what, make, f) => { for (let i = 0; i < 60; i++) { const o = make(); let t = '', n = 0; for (const k in o) { t += k + ' '; if (i % 20 === 19) f(o, n++); } tell(`${what} ${i % 20 === 19}`, t); } };
const above = () => { const p = { p: 1, q: 2, r: 3 }; return () => { const o = Object.create(p); o.a = 1; o.b = 2; return o; }; };
during('delete above', above(), (o, n) => { if (n === 1) delete Object.getPrototypeOf(o).q; });
during('delete own', above(), (o, n) => { if (n === 0) delete o.b; });
during('delete own, there above', above(), (o, n) => { if (n === 0) { delete o.b; Object.getPrototypeOf(o).b = 1; } });
during('add above', above(), (o, n) => { if (n === 0) Object.getPrototypeOf(o)['s' + n] = 1; });
during('other prototype', above(), (o, n) => { if (n === 1) Object.setPrototypeOf(o, { r: 1 }); });
during('hidden below', above(), (o, n) => { if (n === 0) Object.defineProperty(o, 'q', { value: 1, enumerable: false }); });
during('unrelated', above(), () => { Old.prototype['x' + told.length] = 1; });

// a record as prototype that changes all the time, and prototypes that live only for one loop
const scope = {};
for (let i = 0; i < 300; i++) { if (i % 30 === 0) scope['v' + i] = i; const o = Object.create(scope); o.x = 1; tell('scope', names(o)); }
for (let i = 0; i < 300; i++) { const o = Object.create({ ['k' + i % 7]: 1, 5: 1 }); o.x = 1; if (i % 50 < 8) tell('short', names(o)); }
// indexes above are texts, in order for each object
const numbers = Object.create({ 7: 1, 2: 1, z: 1 });
numbers.a = 1;
often('numbers', () => numbers, (o) => { let t = ''; for (const k in o) t += typeof k + k + ' '; return t; });
// lists above, and views
class Rows extends Array {}
Rows.prototype.extra = 1;
const rows = Object.create(Rows.from([1, 2]));
rows.a = 1;
often('rows', (i) => { if (i === 200) Object.getPrototypeOf(rows).push(3); return rows; });
// many shapes, with a collection between
for (let i = 0; i < 2000; i++) { const o = new Old(i); o['s' + i % 40] = 1; if (i % 500 === 499) globalThis.gc?.(); const t = names(o); if (i % 97 === 0) told.push(t); }
console.log(told.join('\n'));
