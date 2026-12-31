// The list that a trap `ownKeys` gives may make its names in getters: those that came first stay what they are while the others are made.
'use strict';
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
const kept = [];
let n = 0;
function others() { gc(); const o = {}; for (let i = 0; i < 400; i++) o[`other${n++}`] = i; kept.push(o); }
const list = { length: 6 };
for (let i = 0; i < 6; i++) Object.defineProperty(list, i, { get() { others(); return `name${i}${'q'.repeat(i)}`; } });
const p = new Proxy({}, { ownKeys: () => list });
for (let round = 0; round < 3; round++) {
  const names = Reflect.ownKeys(p).join(' ');
  if (names !== 'name0 name1q name2qq name3qqq name4qqqq name5qqqqq') throw new Error(names);
}
console.log('ok');
