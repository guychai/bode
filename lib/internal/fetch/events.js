'use strict';
// CloseEvent and ErrorEvent.
const { markTransferMode } = require('internal/worker/js_transferable');
const { Event } = require('internal/event_target');
const { needArgs, wrongThis, toInteger, toDictionary, domString, expose } = require('internal/fetch/headers');

/** An event class with read-only attributes: { name: [default value, conversion] }. */
function define(name, attributes, length = 1) {
  const values = new WeakMap();
  const C = { [name]: class extends Event {
    constructor(type, init = {}) {
      needArgs(`${name} constructor`, arguments.length, 1);
      const late = length === 2; // the constructor of ErrorEvent looks at its arguments after Event has
      if (!late) { type = domString(`${name} constructor`, type, 'type'); init = toDictionary(undefined, init) ?? {}; }
      super(type, init);
      init ??= {};
      markTransferMode(this, false, false);
      const v = {};
      for (const k in attributes) { const [fallback, convert] = attributes[k], given = init[k]; v[k] = given === undefined ? fallback : convert(given, k); }
      values.set(this, v);
    }
  } }[name];
  for (const k in attributes) Object.defineProperty(C.prototype, k, Object.getOwnPropertyDescriptor({ get [k]() { const v = values.get(this); if (v === undefined) throw wrongThis(); return v[k]; } }, k));
  Object.defineProperty(C, 'length', { __proto__: null, value: length, configurable: true });
  expose(C);
  for (const key in attributes) expose(C, key);
  return C;
}
/** on… attributes as undici has them: a handler is a listener as others, and moves behind them when it is set again. */
function defineHandlers(C, check, ...names) {
  const all = new WeakMap();
  for (const name of names) {
    const key = `on${name}`;
    Object.defineProperty(C.prototype, key, Object.getOwnPropertyDescriptor({
      get [key]() { return all.get(check(this))?.[name] ?? null; },
      set [key](fn) {
        let mine = all.get(check(this));
        if (mine === undefined) all.set(this, mine = { __proto__: null });
        if (mine[name]) this.removeEventListener(name, mine[name]);
        const works = typeof fn === 'function', some = works || (typeof fn === 'object' && fn !== null);
        if (some) this.addEventListener(name, works ? fn : () => {});
        mine[name] = some ? fn : null;
      },
    }, key));
  }
}
const string = (v) => `${v}`.toWellFormed();

module.exports = {
  defineHandlers,
  CloseEvent: define('CloseEvent', { __proto__: null, wasClean: [false, Boolean], code: [0, (v) => toInteger(v, 16)], reason: ['', string] }),
  ErrorEvent: define('ErrorEvent', { __proto__: null, message: ['', (v, k) => domString(undefined, v, `undefined.${k}`)], filename: ['', string], lineno: [0, (v) => toInteger(v, 32)], colno: [0, (v) => toInteger(v, 32)], error: [undefined, (v) => v] }, 2),
};
