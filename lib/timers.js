'use strict';
const t = require('internal/timers');
const { deprecate, promisify, defineLazyGetter } = require('internal/util');
module.exports = {
  setTimeout: t.setTimeout, clearTimeout: t.clearTimeout, setImmediate: t.setImmediate, clearImmediate: t.clearImmediate,
  setInterval: t.setInterval, clearInterval: function clearInterval(timer) { t.clearTimeout(timer); },
  _unrefActive: deprecate((item) => { if (item._idleTimeout >= 0) t.insert(item); }, 'timers._unrefActive() is deprecated. Please use timeout.refresh() instead.', 'DEP0127'),
  active: deprecate((item) => { if (item._idleTimeout >= 0) t.insert(item); }, 'timers.active() is deprecated. Please use timeout.refresh() instead.', 'DEP0126'),
};
defineLazyGetter(module.exports, 'promises', () => require('timers/promises'), 'get');
for (const n of ['setTimeout', 'setImmediate']) {
  Object.defineProperty(module.exports[n], promisify.custom, { __proto__: null, enumerable: true, get() { return module.exports.promises[n]; } });
}
