'use strict';
const t = require('internal/timers');
const { promisify, defineLazyGetter } = require('internal/util');
const { validateFunction } = require('internal/validators');

function setTimeout(callback, after, ...args) {
  validateFunction(callback, 'callback');
  return t.insert(new t.Timeout(callback, after, args.length ? args : undefined, false, true));
}
function setInterval(callback, repeat, ...args) {
  validateFunction(callback, 'callback');
  return t.insert(new t.Timeout(callback, repeat, args.length ? args : undefined, true, true));
}
function setImmediate(callback, ...args) {
  validateFunction(callback, 'callback');
  return new t.Immediate(callback, args.length ? args : undefined);
}

module.exports = {
  setTimeout, clearTimeout: t.clearTimeout, setImmediate, clearImmediate: t.clearImmediate,
  setInterval, clearInterval: function clearInterval(timer) { t.clearTimeout(timer); },
};
defineLazyGetter(module.exports, 'promises', () => require('timers/promises'), 'get');
for (const n of ['setTimeout', 'setImmediate']) {
  Object.defineProperty(module.exports[n], promisify.custom, { __proto__: null, enumerable: true, get() { return module.exports.promises[n]; } });
}
