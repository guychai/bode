'use strict';
// CloseEvent and ErrorEvent.
const { Event } = require('internal/event_target');
const { needArgs, wrongThis, expose } = require('internal/fetch/headers');

/** An event class with read-only attributes: { name: [default value, conversion] }. */
function define(name, attributes, length = 1) {
  const values = new WeakMap();
  const C = { [name]: class extends Event {
    constructor(type, init = {}) {
      needArgs(`${name} constructor`, arguments.length, 1);
      super(type, init ?? {});
      const v = {};
      for (const k in attributes) { const [fallback, convert] = attributes[k]; v[k] = init?.[k] === undefined ? fallback : convert(init[k]); }
      values.set(this, v);
    }
  } }[name];
  for (const k in attributes) Object.defineProperty(C.prototype, k, Object.getOwnPropertyDescriptor({ get [k]() { const v = values.get(this); if (v === undefined) throw wrongThis(); return v[k]; } }, k));
  Object.defineProperty(C, 'length', { __proto__: null, value: length, configurable: true });
  expose(C);
  for (const key in attributes) expose(C, key);
  return C;
}
const string = (v) => `${v}`.toWellFormed();

module.exports = {
  CloseEvent: define('CloseEvent', { __proto__: null, wasClean: [false, Boolean], code: [0, (v) => Number(v) & 0xffff], reason: ['', string] }),
  ErrorEvent: define('ErrorEvent', { __proto__: null, message: ['', string], filename: ['', string], lineno: [0, (v) => Number(v) >>> 0], colno: [0, (v) => Number(v) >>> 0], error: [undefined, (v) => v] }, 2),
};
