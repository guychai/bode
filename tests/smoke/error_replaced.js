'use strict';
// Stacks while the global name Error means something else, as with libraries that put a Proxy around it: how long they are is up to the original one
const Original = Error, deep = (n, f) => (n ? deep(n - 1, f) : f());
const show = (what) => {
  const frames = (e) => (e.stack === undefined ? 'none' : e.stack.split('\n').length - 1), o = {};
  Original.captureStackTrace(o);
  console.log(what, deep(20, () => frames(new Original('x'))), deep(20, () => frames(new TypeError('x'))), typeof o.stack, deep(20, () => { try { null.x; } catch (e) { return frames(e); } }));
};
show('usual');
globalThis.Error = { stackTraceLimit: 3 }; show('an object');
Original.stackTraceLimit = 5; show('five');
globalThis.Error = new Proxy(Original, { construct: (t, a, n) => Reflect.construct(t, a, n) }); show('a proxy');
Error.stackTraceLimit = 7; show('set through it');
// what depd does, which Express loads
const sites = () => {
  const before = Error.prepareStackTrace, limit = Error.stackTraceLimit, o = {};
  Error.prepareStackTrace = (e, s) => s;
  Error.stackTraceLimit = Math.max(10, limit);
  Error.captureStackTrace(o);
  const s = o.stack.slice(1);
  Error.prepareStackTrace = before;
  Error.stackTraceLimit = limit;
  return s;
};
console.log(typeof sites()[0].getFileName());
globalThis.Error = 5; show('a number');
delete globalThis.Error; show('nothing');
globalThis.Error = Original; Error.stackTraceLimit = 'many'; show('no number');
Error.stackTraceLimit = 0; show('zero');
