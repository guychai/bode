'use strict';
// The hooks behind v8.promiseHooks and the PROMISE resources of async_hooks.
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');

const lists = { __proto__: null, init: [], before: [], after: [], settled: [] };
const runner = (list) => (...args) => {
  const errors = [];
  for (const hook of list.slice()) try { Reflect.apply(hook, undefined, args); } catch (err) { errors.push(err); }
  for (const err of errors) if (!(err instanceof RangeError && err.message === 'Maximum call stack size exceeded')) require('internal/process/task_queues').triggerUncaughtException(err, false);
};
const runners = { __proto__: null };
for (const k in lists) runners[k] = runner(lists[k]);
function update() { const f = (k) => (lists[k].length > 0 ? runners[k] : undefined); sys.setPromiseHooks(f('init'), f('before'), f('after'), f('settled')); }

/** Plain functions only: an async one would create promises for ever. */
function validatePlainFunction(value, name) {
  if (typeof value !== 'function' || require('util/types').isAsyncFunction(value)) throw new ERR_INVALID_ARG_TYPE(name, 'Function', value);
}
const useHook = (name) => (hook) => {
  validatePlainFunction(hook, `${name}Hook`);
  const list = lists[name];
  list.push(hook);
  update();
  return () => { const i = list.indexOf(hook); if (i >= 0) { list.splice(i, 1); update(); } };
};
const onInit = useHook('init'), onBefore = useHook('before'), onAfter = useHook('after'), onSettled = useHook('settled');
function createHook({ init, before, after, settled } = {}) {
  const stops = [];
  if (init) stops.push(onInit(init));
  if (before) stops.push(onBefore(before));
  if (after) stops.push(onAfter(after));
  if (settled) stops.push(onSettled(settled));
  return () => { for (const stop of stops) stop(); };
}
module.exports = { createHook, onInit, onBefore, onAfter, onSettled };
