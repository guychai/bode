// Taking properties away in hot functions: the last one, which machine code does itself, and all that only looks like it.
'use strict';
const out = [];
const say = (name, ...what) => out.push(name + ': ' + what.join(' '));
const names = (o) => Reflect.ownKeys(o).map(String).join(',');

function byName(o) { return delete o.gone; }
function byKey(o, k) { return delete o[k]; }
function warm(make) { for (let i = 0; i < 3000; i++) { byName(make(i)); byKey(make(i), 'gone'); } }

// objects of many shapes, with values in the object and beside it
const makes = [];
for (let n = 0; n < 14; n++) {
  makes.push((i) => { const o = {}; for (let k = 0; k < n; k++) o['p' + k] = i + k; o.gone = i; return o; });
}
for (let round = 0; round < 3; round++) for (const make of makes) warm(make);
for (let n = 0; n < makes.length; n++) {
  const o = makes[n](7);
  const p = makes[n](8);
  const r = [byName(o), byKey(p, 'gone'), 'gone' in o, 'gone' in p, o.gone, p.gone];
  o.other = 'x'; p.gone = 'y'; o.last = 'z';
  say('of ' + n, ...r, names(o), names(p), Object.values(o).join(), Object.values(p).join(), JSON.stringify(o));
}

// what is no last property, or none at all, or not to be taken
const cases = {
  first: () => ({ gone: 1, b: 2 }),
  none: () => ({ a: 1 }),
  empty: () => ({}),
  accessor: () => Object.defineProperty({ a: 1 }, 'gone', { get() { return 5; }, configurable: true, enumerable: true }),
  hidden: () => Object.defineProperty({ a: 1 }, 'gone', { value: 5, configurable: true }),
  readonly: () => Object.defineProperty({ a: 1 }, 'gone', { value: 5, configurable: true, enumerable: true }),
  fixed: () => Object.defineProperty({ a: 1 }, 'gone', { value: 5 }),
  frozen: () => Object.freeze({ a: 1, gone: 2 }),
  sealed: () => Object.seal({ a: 1, gone: 2 }),
  closed: () => Object.preventExtensions({ a: 1, gone: 2 }),
  inherited: () => Object.create({ gone: 3 }),
  over: () => Object.assign(Object.create({ gone: 3 }), { gone: 4 }),
  bare: () => Object.assign(Object.create(null), { a: 1, gone: 4 }),
  array: () => Object.assign([1, 2], { gone: 4 }),
  array3: () => Object.assign([1, 2], { a: 1, b: 2, c: 3, gone: 4 }),
  func: () => Object.assign(function f() {}, { gone: 4 }),
  date: () => Object.assign(new Date(0), { gone: 4 }),
  map: () => Object.assign(new Map(), { gone: 4 }),
  proxy: () => new Proxy({ gone: 1 }, { deleteProperty(t, k) { return Reflect.deleteProperty(t, k); } }),
  refuses: () => new Proxy({ gone: 1 }, { deleteProperty() { return false; } }),
  number: () => 5,
  text: () => 'abc',
  undef: () => undefined,
  nul: () => null,
};
const attempt = (f, ...a) => { try { return f(...a); } catch (e) { return e.name + ': ' + e.message; } };
for (let round = 0; round < 40; round++) {
  for (const [name, make] of Object.entries(cases)) {
    const a = make(); const b = make();
    const r = [attempt(byName, a), attempt(byKey, b, 'gone')];
    if (round === 39) say(name, ...r, a === Object(a) ? names(a) + ' ' + names(b) + ' ' + a.gone : '');
  }
}

// keys that are no names, or that become some
let asked = 0;
const keys = ['gone', 'go' + 'ne', ['go', 'ne'].join(''), 1, '1', 1.5, -0, '-0', Symbol.iterator, null, undefined, true, { toString() { asked++; return 'gone'; } }, '4294967295', ''];
for (let round = 0; round < 300; round++) {
  for (const k of keys) {
    const o = { a: 1 };
    o[k] = 2;
    const r = byKey(o, k);
    if (round === 299) say('key ' + (typeof k === 'object' && k ? 'object' : String(k)), r, names(o));
  }
}
say('asked', asked);

// prototypes that lose what others found through them
function read(o) { return o.gone; }
const proto = { a: 1 };
const child = Object.create(proto);
const seen = [];
for (let i = 0; i < 6000; i++) {
  proto.gone = i;
  let r = 0;
  for (let k = 0; k < 3; k++) r += read(child);
  byName(proto);
  if (read(child) !== undefined) throw new Error('found what is gone');
  if (i % 2000 === 0) seen.push(r);
}
say('prototype', seen.join());

// known shapes in the same function: what is read after it must not be what was known before
function around(o, p) {
  const before = o.gone;
  const same = p.gone;
  delete o.gone;
  const after = p.gone;
  o.next = 'n';
  return [before, same, after, p.next, o.gone === undefined, p.a].join('/');
}
let last;
for (let i = 0; i < 5000; i++) { const o = { a: i, gone: i + 1 }; last = around(o, i % 3 ? o : { a: 9, gone: 8 }); }
say('around', last, around({ a: 1, gone: 2 }, { a: 3, gone: 4 }));

// while `for…in` goes on, and in a loop that adds and takes away
function walk(o) { const r = []; for (const k in o) { r.push(k); delete o.z; } return r.join(''); }
for (let i = 0; i < 2000; i++) last = walk({ a: 1, b: 2, z: 3 });
say('for in', last);
const held = {};
for (let i = 0; i < 20000; i++) { held['k' + (i % 5)] = [i]; if (i % 5 === 4) for (let k = 4; k >= 0; k--) if (held['k' + k][0] !== i - 4 + k || !byKey(held, 'k' + k)) throw new Error('wrong value'); }
say('held', names(held), Object.keys(held).length);

// names that are put together anew each time, as many as there are
const put = [{}, { a: 1 }, { a: 1, b: 2 }];
let left = 0;
for (let i = 0; i < 20000; i++) {
  const o = put[i % 3], name = 'n' + (i >> 2) % 12;
  o[name] = i;
  if (o[name] !== i) throw new Error('wrong value');
  if (i % 7 === 0 && i > 12000) { left += Object.keys(o).length; }
  if (!byKey(o, 'n' + (i >> 2) % 12) || name in o) throw new Error('still there');
}
say('put together', left, put.map(names).join(' '));

// the value is let go of
const many = {};
for (let i = 0; i < 3000; i++) { many.a = 1; many.b = 2; many.c = 3; many.d = [i]; many.gone = { i }; byName(many); if (many.d[0] !== i) throw new Error('lost'); delete many.d; delete many.c; }
say('many', names(many), JSON.stringify(many));
console.log(out.join('\n'));
