'use strict';
const { codes: { ERR_TRACE_EVENTS_CATEGORY_REQUIRED, ERR_TRACE_EVENTS_UNAVAILABLE } } = require('internal/errors');
if (process._isWorker) throw new ERR_TRACE_EVENTS_UNAVAILABLE();
const { inspect } = require('internal/inspect');
const { validateObject, validateStringArray } = require('internal/validators');
const { tracing } = require('internal/trace_events');

const kMaxTracingCount = 10;
const active = new Set();
class Tracing {
  #categories; #enabled = false;
  constructor(categories) { this.#categories = [...categories]; }
  enable() {
    if (this.#enabled) return;
    require('internal/trace_writer').checkPermission();
    this.#enabled = true;
    require('internal/trace_writer').turnOn(this.#categories);
    active.add(this);
    if (active.size > kMaxTracingCount) process.emitWarning(`Possible trace_events memory leak detected. There are more than ${kMaxTracingCount} enabled Tracing objects.`);
  }
  disable() {
    if (!this.#enabled) return;
    this.#enabled = false;
    require('internal/trace_writer').turnOff(this.#categories);
    active.delete(this);
  }
  get enabled() { return this.#enabled; }
  get categories() { return this.#categories.join(','); }
  [inspect.custom](depth) {
    if (typeof depth === 'number' && depth < 0) return this;
    return `Tracing ${inspect({ enabled: this.enabled, categories: this.categories })}`;
  }
}
function createTracing(options) {
  validateObject(options, 'options');
  validateStringArray(options.categories, 'options.categories');
  if (options.categories.length === 0) throw new ERR_TRACE_EVENTS_CATEGORY_REQUIRED();
  return new Tracing(options.categories);
}
const getEnabledCategories = () => (tracing.on ? require('internal/trace_writer').enabled() : undefined);
module.exports = { createTracing, getEnabledCategories };
