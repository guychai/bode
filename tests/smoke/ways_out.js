// Where machine code leaves an instruction to the interpreter after all, every value has to be back in its place, also one whose
// register was needed for that instruction: what was just read from a property, or anything while all registers are in use.
'use strict';
const assert = require('node:assert');
function sum() { let s = this.k; for (let i = 0; i < arguments.length; i++) s += arguments[i] ?? 100; return s; }
const over = Array.from({ length: 40 }, (_, i) => i), lists = [[1], [1, 2], [1, 2, 3], [], over, [1, , 3], [4, 5, 6, 7, 8, 9, 10, 11, 12], { length: 2, 0: 5, 1: 6 }];
const texts = ['abc', 'word', '', ' x', 'y ', '\u00a0z', 'plain'], sizes = [1, 3, 2, 4, 100, 3, 300, 2];
const wants = lists.map((l) => sum.apply({ k: 1 }, l)), trims = texts.map((t) => t.trim());

/** What a function has in registers at one time: objects, texts, whole numbers and others. */
function step(kind, n) {
  const self = { k: 1 }, one = { v: 1 }, two = { v: 2 }, three = { v: 3 }, four = { v: 4 };
  let a = 1, b = 2, c = 3, d = 4, e = 5, f = 6, t = 'left', u = 'right', all = 0;
  for (let i = 0; i < n; i++) {
    const at = i % (i < n - 60 ? 3 : 8), x = one.v + a, y = two.v + b, z = three.v + c, w = four.v + d, f2 = sum;
    if (kind === 0) { const l = lists[at], got = Reflect.apply(f2, self, l); if (got !== wants[at]) throw new Error('Reflect.apply ' + at + ': ' + got); }
    else if (kind === 1) { const l = lists[at], got = f2.apply(self, l); if (got !== wants[at]) throw new Error('apply ' + at + ': ' + got); }
    else if (kind === 2) { const l = at === 7 ? lists[0] : lists[at], got = f2.call(self, ...l); if (got !== wants[at === 7 ? 0 : at]) throw new Error('spread ' + at + ': ' + got); }
    else if (kind === 3) { const m = sizes[at], got = new Array(m); if (got.length !== m) throw new Error('new Array ' + m + ': ' + got.length); }
    else if (kind === 4) { const m = texts[at % 7], got = m.trim(); if (got !== trims[at % 7]) throw new Error('trim ' + at + ': ' + got); }
    else { const m = at === 6 ? -a : a, got = (m - 1) * 0; if (Object.is(got, -0) !== m < 1) throw new Error('times ' + at + ': ' + got); }
    all += x + y + z + w + e + f + t.length + u.length;
    if (x !== one.v + a || y !== two.v + b || z !== three.v + c || w !== four.v + d || self.k !== 1 || t !== 'left' || u !== 'right') throw new Error('changed at ' + i);
    a = (a + 1) & 7; b = (b + 3) & 15; c ^= a; d = (d + b) & 31; e = c + 1; f = d - 1;
  }
  return all;
}
const made = lists.map((args) => ({ run: sum, k: 1, args, size: 0, text: '' }));
made.forEach((m, i) => { m.size = sizes[i]; m.text = texts[i % 7]; });
/** The same with operands that come from properties. */
function read(kind, n) {
  let all = 0;
  for (let i = 0; i < n; i++) {
    const at = i % (i < n - 60 ? 3 : 8), m = made[at];
    let got, want = wants[at];
    if (kind === 0) got = Reflect.apply(m.run, m, m.args);
    else if (kind === 1) got = m.run.apply(m, m.args);
    else if (kind === 2) got = at === 7 ? want : m.run(...m.args);
    else if (kind === 3) { got = new Array(m.size).length; want = m.size; }
    else if (kind === 4) { got = m.text.trim(); want = trims[at % 7]; }
    else { got = m.size * 0; want = 0; }
    if (got !== want) throw new Error('read ' + kind + ', ' + at + ': ' + got);
    all += at;
  }
  return all;
}
for (let kind = 0; kind < 6; kind++) {
  const first = read(kind, 5000);
  for (let r = 0; r < 3; r++) assert.strictEqual(read(kind, 5000), first);
}
for (let kind = 0; kind < 6; kind++) {
  const first = step(kind, 5000);
  for (let r = 0; r < 3; r++) assert.strictEqual(step(kind, 5000), first);
}
console.log('ok');
