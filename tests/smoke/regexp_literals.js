'use strict';
// Literals of regular expressions share a table of places from which machine code takes their programs. More of them than it has room for, in many orders:
// each must be the one that is written there, new each time, with what belongs to it.
const COUNT = 700;
const make = [], flags = ['', 'g', 'i', 'y', 'gi'];
for (let k = 0; k < COUNT; k++) make.push(new Function(`return /^(k)${k}x$/${flags[k % 5]}`));
let wrong = 0;
const seen = new Set();
function look(k) {
  const r = make[k]();
  if (r.source !== `^(k)${k}x$` || r.flags !== flags[k % 5] || r.lastIndex !== 0) wrong++;
  if (!r.test(`k${k}x`) || r.test(`k${k + 1}x`)) wrong++;
  r.lastIndex = 5;
  r.mine = k;
  return r;
}
for (const step of [1, 7, 64, 128, 255, 256, 257]) for (let i = 0; i < 3000; i++) look(i * step % COUNT);
// few that take turns, as in a program
for (let a = 0; a < 40; a++) for (let i = 0; i < 200; i++) look((a * 17 + i % 5 * 128) % COUNT);
for (let i = 0; i < 50; i++) seen.add(make[3]());
console.log(wrong, seen.size);
// new ones made while others are at work, and texts that go away again
for (let round = 0; round < 6; round++) {
  const late = [];
  for (let k = 0; k < 60; k++) late.push(new Function(`return /late${round}_${k}(?<n>\\d)/`));
  for (let i = 0; i < 4000; i++) { const k = i % 60; if (late[k]().exec(`late${round}_${k}7`)?.groups.n !== '7') wrong++; if (i % 9 === 0) look(i % COUNT); }
  globalThis.gc?.();
}
// the constructor goes the same way
for (let i = 0; i < 4000; i++) { const k = i % 300; if (!new RegExp(`^c${k}$`).test(`c${k}`) || new RegExp(`^c${k}$`).test(`c${k}0`)) wrong++; }
console.log(wrong);
if (wrong) process.exitCode = 1;
