'use strict';
// One script in several contexts, whose functions are hot in each of them by turns: what they make has the prototypes of the context
// that they belong to, also where machine code calls functions that it knows.
const vm = require('node:vm');
const assert = require('node:assert');

const script = new vm.Script(`(() => {
  function list(i) { let made = [i]; for (let k = 0; k < 2; k++) made = [k, made.length]; return made; }
  function plain(i) { let made = { i }; for (let k = 0; k < 2; k++) made = { i: made.i, k }; return made; }
  function fails(i) { for (let k = 0; k < 2; k++) if (k === 1) return i.length; }
  const arrow = (i) => { let made; for (let k = 0; k < 2; k++) made = () => i + k; return made; };
  function sloppy() { for (let k = 0; k < 2; k++) if (k === 1) return this; }
  return {
    many(n, what = 1) {
      let wrong = 0;
      for (let i = 0; i < n; i++) {
        if (Object.getPrototypeOf(list(what)) !== Array.prototype) wrong++;
        if (Object.getPrototypeOf(plain(what)) !== Object.prototype) wrong++;
        if (Object.getPrototypeOf(arrow(what)) !== Function.prototype) wrong++;
        if (sloppy() !== globalThis) wrong++;
      }
      try { fails(null); } catch (e) { if (!(e instanceof TypeError)) wrong++; }
      return wrong;
    },
    alone(n) { return [list, plain, arrow, sloppy, fails]; },
  };
})()`);

// one function that has machine code for another context already when its caller gets hot
const single = new vm.Script(`(() => {
  function make(i) { let list = [i]; for (let k = 0; k < 2; k++) list = [k, list.length]; return list; }
  function many(n) { let wrong = 0; for (let i = 0; i < n; i++) if (Object.getPrototypeOf(make(i)) !== Array.prototype) wrong++; return wrong; }
  return { make, many };
})()`);
const [first, second] = [single.runInContext(vm.createContext({})), single.runInContext(vm.createContext({}))];
for (let i = 0; i < 6000; i++) second.make(i);
assert.deepStrictEqual([first.many(9000), second.many(9000), first.many(9000)], [0, 0, 0]);

const contexts = [];
for (let i = 0; i < 3; i++) contexts.push(script.runInContext(vm.createContext({})));
// the functions get machine code for the second context first, and callers in the others find it there
for (const f of contexts[1].alone()) for (let i = 0; i < 4000; i++) f('x');
const wrong = [];
// values of other kinds have the functions begin anew, and then it may be another context that they get code for
const values = [1, 'text', 1.5, null, [], 2n, {}, undefined];
for (let round = 0; round < 24; round++) wrong.push(contexts[round % 3].many(1500, values[round % 8]));
for (const c of contexts) wrong.push(c.many(3000));
assert.deepStrictEqual(wrong, wrong.map(() => 0));
console.log('ok');
