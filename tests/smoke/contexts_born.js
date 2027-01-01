'use strict';
// Contexts of node:vm that come and go, as test runners make one for each test: what stays must keep its machine code, and a new context with the number of a dead one
// must not find anything that was noted for that.
const vm = require('node:vm');
require('node:v8').setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');

// one script for all: what strings, numbers, names of the global object and iterators say in each
const script = new vm.Script(`(function (n) {
  'use strict';
  let t = 0;
  for (let i = 0; i < 400; i++) {
    t += 'abc'.tag + (5).tag + mark + 'abc'.length;
    for (const x of [1, 2, 3]) t += x;
    const [a, b] = [i, n];
    t += a + b + [...'ab'].length + Math.max(1, 2) + (true).tag;
  }
  return t;
})`);
const plain = (n) => { let t = 0; for (let i = 0; i < 400; i++) t += n + 1 + n + 2 + n + 3 + 3 + (n % 5 === 4 ? 1 : 6) + i + n + 2 + (n % 7 === 3 ? 9 : 2) + n + 3; return t; };
let wrong = 0;
for (let n = 0; n < 120; n++) {
  const c = vm.createContext({});
  vm.runInContext(`String.prototype.tag = ${n + 1}; Number.prototype.tag = ${n + 2}; Boolean.prototype.tag = ${n + 3}; globalThis.mark = ${n + 3};
    ${n % 5 === 4 ? 'Array.prototype[Symbol.iterator] = function* () { if (this.length === 3) yield 1; else for (let i = 0; i < this.length; i++) yield this[i]; };' : ''}
    ${n % 7 === 3 ? 'Math.max = () => 9;' : ''}`, c);
  const f = script.runInContext(c);
  for (let k = 0; k < 3; k++) if (f(n) !== plain(n)) { wrong++; console.log(`context ${n}: ${f(n)}, not ${plain(n)}`); }
  if (n % 20 === 19) gc();
}
console.log('wrong:', wrong);

// what stays is as fast while others are born. (Once it lost its code for every seventh, and had to wait for the next longer and longer: 15 times as slow)
const work = vm.runInContext(`class Sum { constructor(x) { this.x = x; } get value() { return this.x; } add(o) { return new Sum(this.value + o.value); } }
  (function (n) { let s = new Sum(0); const list = []; for (let i = 0; i < n; i++) { s = s.add(new Sum(i)); list.push(s.value); } return list.map((x) => x + 1).length + s.value; })`, vm.createContext({}));
function time(born) {
  let all = 0;
  for (let r = 0; r < 300; r++) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < 10; i++) work(300);
    all += Number(process.hrtime.bigint() - start);
    if (born) vm.runInNewContext('1');
  }
  return all;
}
time(false);
// (the first time alone counts: afterwards that had become as slow)
const alone = Math.min(time(false), time(false)), best = Math.min(time(true), time(true), time(true)) / alone;
console.log(best < 5 ? 'as fast' : `${best.toFixed(1)} times as slow`);

// making a context asks nothing of the program's own iterators
const listed = Object.getPrototypeOf([][Symbol.iterator]());
let told = 0;
listed.return = function () { told++; return {}; };
vm.createContext({});
delete listed.return;
console.log('told:', told);
