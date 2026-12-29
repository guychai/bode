// Error.stackTraceLimit: errors have no stack when it is no number, and as many frames as it says when it is a large one.
'use strict';
const assert = require('assert');
const { inspect } = require('util');

const own = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit');
const thrown = (f) => { try { f(); } catch (e) { return e; } };
const deep = (n) => (n ? deep(n - 1) : new Error('deep').stack.split('\n').length - 1);
const found = [];

const ways = {
  undefined: () => { Error.stackTraceLimit = undefined; },
  text: () => { Error.stackTraceLimit = '5'; },
  gone: () => { delete Error.stackTraceLimit; },
  getter: () => { Object.defineProperty(Error, 'stackTraceLimit', { get: () => 5, configurable: true }); },
  NaN: () => { Error.stackTraceLimit = NaN; },
  negative: () => { Error.stackTraceLimit = -1; },
  one: () => { Error.stackTraceLimit = 1.7; },
};
for (const [name, set] of Object.entries(ways)) {
  set();
  const e = new TypeError('x'), o = {};
  Error.captureStackTrace(o);
  let asked = 0;
  Error.prepareStackTrace = (_, sites) => { asked++; return sites.length; };
  const prepared = new Error('y').stack;
  delete Error.prepareStackTrace;
  const all = [e, thrown(() => null.a), o, thrown(() => assert.strictEqual(1, 2))].map((x) => (typeof x.stack === 'string' ? x.stack.split('\n    at ').length - 1 : x.stack));
  const shown = typeof e.stack === 'string' ? '' : inspect(e);
  e.stack = 'mine';
  found.push([name, all, prepared, asked, shown, Object.hasOwn(o, 'stack'), e.stack]);
  Object.defineProperty(Error, 'stackTraceLimit', own);
}
const none = (name) => [name, [undefined, undefined, undefined, undefined], undefined, 0, '[TypeError: x]', true, 'mine'];
const some = (name, n) => [name, [n, n, n, n], n, 1, '', true, 'mine'];
assert.deepStrictEqual(found, [none('undefined'), none('text'), none('gone'), none('getter'), some('NaN', 0), some('negative', 0), some('one', 1)]);

Error.stackTraceLimit = 250;
assert.strictEqual(deep(1000), 250);
Error.stackTraceLimit = Infinity;
assert(deep(1000) > 1000);
Object.defineProperty(Error, 'stackTraceLimit', own);
assert.strictEqual(deep(1000), 10);
console.log('ok');
