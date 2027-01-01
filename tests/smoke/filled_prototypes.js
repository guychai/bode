'use strict';
// Objects that inherit from tables which are filled by number later, as the enumerations of protobufjs, and what hot code knew of them by then.
const out = [], say = (...a) => out.push(a.join(' '));
class Enum {
  constructor(names) { this.byId = {}; this.values = Object.create(this.byId); if (names) for (const k of Object.keys(names)) this.byId[this.values[k] = names[k]] = k; }
  add(name, id) { if (this.values[name] !== undefined) throw Error(name); if (this.byId[id] !== undefined) throw Error(String(id)); this.byId[this.values[name] = id] = name; return this; }
}
const sum = (e) => { let s = 0; for (const k of Object.keys(e.values)) s += e.values[k]; for (const k in e.values) s++; return s; };
let h = 0;
for (let i = 0; i < 3000; i++) { h += sum(new Enum({ ['A' + i % 7]: 0, B: 1, C: 2 })); h += sum(new Enum().add('X' + i % 5, 0).add('Y', 1).add('Z', 5)); }
say(h);

// the same index through the prototype: absent, then there, then gone, then a getter, then read only
const read = (o, i) => o[i], has = (o, i) => i in o, put = (o, i, v) => { o[i] = v; return o[i]; };
for (const make of [() => ({}), () => ({ a: 1, b: 2, c: 3, d: 4 }), () => [], () => Object.create({ up: 1 })]) {
  for (let round = 0; round < 12; round++) {
    const table = make(), low = Object.create(table), lows = [low, Object.create(table, { own: { value: 1, writable: true } }), Object.create(low)];
    low.x = 1;
    const look = (what) => { let t = ''; for (let j = 0; j < 400; j++) { const o = lows[j % 3]; const v = `${read(o, 3)}${has(o, 3)}${read(o, 40)}`; if (j > 396) t += v + ';'; } say(round, what, t); };
    look('empty'); table[3] = 'three'; look('given'); table[40] = 'far'; look('far'); delete table[3]; look('gone'); table[3] = 'again'; look('again');
    Object.defineProperty(table, 3, { get() { return 'got' + (this === low); }, set(v) { this.was = v; }, configurable: true }); look('getter');
    say(put(low, 3, 7), low.was, Object.keys(low).join()); Object.defineProperty(table, 3, { value: 'fixed', writable: false });
    try { put(low, 3, 8); } catch (e) { say(e.name); } look('fixed');
  }
}
// adding an index below a prototype that changes its mind
for (let round = 0; round < 8; round++) {
  class Digits { constructor() { this.t = 0; } }
  const fill = (n) => { const d = new Digits(); for (let i = 0; i < n; i++) d[i] = i; return d; };
  let s = 0; for (let j = 0; j < 300; j++) s += Object.keys(fill(j % 12)).length;
  Digits.prototype[5] = 'five'; for (let j = 0; j < 300; j++) { const d = fill(j % 12); s += Object.keys(d).length + (d[5] === 'five' ? 1 : 0); }
  let caught = 0; Object.defineProperty(Digits.prototype, 7, { set(v) { caught++; }, configurable: true }); for (let j = 0; j < 300; j++) s += Object.keys(fill(j % 12)).length;
  Object.defineProperty(Digits.prototype, 2, { value: 1, writable: false, configurable: true }); let threw = 0; for (let j = 0; j < 300; j++) try { s += Object.keys(fill(j % 12)).length; } catch { threw++; }
  say(s, caught, threw);
}
Object.prototype[11] = 'eleven'; say(read({}, 11), read([], 11), has({ 1: 1 }, 11)); delete Object.prototype[11]; say(read({}, 11), read([], 11), has({ 1: 1 }, 11));
console.log(out.join('\n'));
