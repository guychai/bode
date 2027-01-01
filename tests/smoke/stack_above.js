'use strict';
// The second argument of Error.captureStackTrace: a function that is running hides itself and what it called, one that is not hides everything,
// and anything else is ignored: @hapi/pinpoint gives the `this` that its function has there, and joi asks it for the caller.
const count = (above) => {
  const { prepareStackTrace } = Error, target = {};
  Error.prepareStackTrace = (error, sites) => sites;
  Error.captureStackTrace(target, above);
  const { stack } = target;
  Error.prepareStackTrace = prepareStackTrace;
  return stack.length;
};
function f(above) { return count(above); }
function rec(n, above) { return n > 0 ? rec(n - 1, above) : f(above); }
Error.stackTraceLimit = 5;
const kinds = { object: {}, array: [], undefined, null: null, number: 1, string: 'f', symbol: Symbol('f'), f, count, rec, 'another function': () => 1, class: class {}, native: Math.max,
  bound: f.bind(null), 'bound native': Math.max.bind(null), proxy: new Proxy(f, {}), date: new Date(0), promise: Promise.resolve() };
for (const [name, above] of Object.entries(kinds)) console.log(name, rec(9, above));

exports.location = function location(depth) {
  const { prepareStackTrace } = Error, target = {};
  Error.prepareStackTrace = (error, sites) => sites;
  Error.captureStackTrace(target, this);
  const site = target.stack[depth + 1];
  Error.prepareStackTrace = prepareStackTrace;
  return `${site.getFunctionName()} ${site.getLineNumber()}`;
};
class Tracer { constructor() { this.seen = new Set(); } note(n) { this.seen.add(exports.location(n)); } }
const tracer = new Tracer();
function caller(n) { tracer.note(n); }
for (let i = 0; i < 3000; i++) caller(1);
console.log([...tracer.seen]);
