'use strict';
// Asynchronous stack traces: where the timer, tick or promise whose callback runs now was made. Only kept
// while some client asked for it with Debugger.setAsyncCallStackDepth.
const agent = require('internal/inspector/agent');

let on = false, hook, stopPromises, registered;
const origins = new Map(); // async id -> { description, callFrames, parent }
const promises = new WeakMap(); // promise made by then() -> the same
const running = [];

function origin(description) {
  const callFrames = agent.stackOf(undefined, 60).filter((f) => !f.url.startsWith('node:internal/async_hooks') && !f.url.startsWith('node:internal/inspector') && !f.url.startsWith('node:internal/promise_hooks'));
  return callFrames.length === 0 ? undefined : { description, callFrames, parent: running.at(-1) };
}
const depth = () => Math.max(0, ...[...agent.sessions].map((s) => s.debugger?.asyncDepth ?? 0));

function enable() {
  on = true;
  const { createHook } = require('async_hooks');
  hook = createHook({
    trackPromises: false,
    init(id, type) { const o = origin(type); if (o !== undefined) origins.set(id, o); },
    before(id) { running.push(origins.get(id)); },
    after() { running.pop(); },
    destroy(id) { origins.delete(id); },
  }).enable();
  stopPromises = require('internal/promise_hooks').createHook({
    init(promise, parent) { if (parent !== undefined) promises.set(promise, origin('Promise.then')); },
    before(promise) { running.push(promises.get(promise)); },
    after() { running.pop(); },
  });
  registered?.enable();
}
function disable() {
  on = false;
  hook.disable();
  stopPromises();
  origins.clear();
  running.length = 0;
  registered?.disable();
}
/** Some client asked for traces, or no longer wants them. */
function update() {
  const wanted = depth() > 0;
  if (wanted && !on) enable(); else if (!wanted && on) disable();
}
/** The trace of what runs now, for a client. */
function parentOf(session) {
  const max = session.debugger?.asyncDepth ?? 0;
  const describe = (o, n) => (o === undefined || n === 0 ? undefined : { description: o.description, callFrames: o.callFrames, parent: describe(o.parent, n - 1) });
  return on ? describe(running.findLast((o) => o !== undefined), max) : undefined;
}
module.exports = { update, parentOf, isOn: () => on, registerAsyncHook(whenOn, whenOff) { registered = { enable: whenOn, disable: whenOff }; } };
