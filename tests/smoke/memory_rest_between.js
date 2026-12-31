// Empty pages go back to the system while a program sleeps, and what lives between them stays as it is: also where pages are larger than 4 KB
'use strict';
const assert = require('node:assert');
let seed = 7;
const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
// a few that stay, and many that do not, in rows of all lengths
const kept = [];
const fill = (n) => {
  for (let i = 0; i < n;) {
    for (let k = random(130) + 1; k > 0; k--) { const v = i++; kept.push({ v, own: { v, get: () => v } }); }
    let dead = null;
    for (let k = random(6000); k > 0; k--) dead = { i: i++, dead: null };
  }
};
const look = () => { for (const { v, own } of kept) if (own.v !== v || own.get() !== v) assert.fail(`${v} is ${own.v} and ${own.get()}`); };
let turns = 0;
(function turn() {
  fill(300000);
  look();
  // (longer than a program waits before it looks after its memory)
  setTimeout(() => { look(); if (++turns < 3) turn(); else console.log('ok', kept.length > 1000); }, 1500);
})();
