'use strict';
// --trace-promises: tells on stderr when promises are made and settled, and where.
const { createHook } = require('internal/promise_hooks');

function start() {
  const ids = new WeakMap();
  let count = 0;
  const { rawDebug } = sys;
  const idOf = (promise) => { let id = ids.get(promise); if (id === undefined) ids.set(promise, id = count++); return id; };
  const print = (text, hook) => {
    const at = {};
    Error.captureStackTrace(at, hook);
    const frames = `${at.stack}`.replace(/^[^\n]*\n?/, '');
    rawDebug(`[--trace-promises] ${text}\n${frames === '' ? '' : `${frames}\n\n`}`);
  };
  createHook({
    init: function init(promise, parent) {
      const from = parent !== undefined ? `promise #${idOf(parent)} ` : '';
      print(`${from}created promise #${idOf(promise)}`, init);
    },
    settled: function settled(promise) { print(`resolved promise #${idOf(promise)}`, settled); },
  });
}
module.exports = { start };
