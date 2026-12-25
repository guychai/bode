'use strict';
const { codes: { ERR_INVALID_THIS } } = require('internal/errors');
const DOMException = require('internal/domexception');
const { kClone, kDeserialize } = require('internal/worker/js_transferable');

/** QuotaExceededError (https://webidl.spec.whatwg.org/#quotaexceedederror): a DOMException that says how much was asked for. */
class QuotaExceededError extends DOMException {
  #quota; #requested;
  constructor(message = '', options = {}) {
    super(message, 'QuotaExceededError');
    const read = (key) => {
      if (options === null || options === undefined || !(key in options)) return null;
      const n = Number(options[key]);
      if (!Number.isFinite(n)) throw new TypeError(`Cannot convert options.${key} to a double: the value is ${Number.isNaN(n) ? 'NaN' : 'Infinity'}`);
      if (n < 0) throw new RangeError(`options.${key} must not be negative`);
      return n;
    };
    this.#quota = read('quota');
    this.#requested = read('requested');
    if (this.#quota !== null && this.#requested !== null && this.#requested < this.#quota) throw new RangeError('options.requested must not be less than options.quota');
  }
  [kClone]() { const c = super[kClone](); return { data: { ...c.data, quota: this.#quota, requested: this.#requested }, deserializeInfo: 'internal/quota_exceeded:QuotaExceededError' }; }
  [kDeserialize](d) { super[kDeserialize](d); this.#quota = d.quota; this.#requested = d.requested; }
  static #check(o) { if (o === null || typeof o !== 'object' || !(#quota in o)) throw new ERR_INVALID_THIS('QuotaExceededError'); return o; }
  get quota() { return QuotaExceededError.#check(this).#quota; }
  get requested() { return QuotaExceededError.#check(this).#requested; }
}
Object.defineProperties(QuotaExceededError.prototype, {
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'QuotaExceededError' },
  quota: { __proto__: null, enumerable: true }, requested: { __proto__: null, enumerable: true },
  [kClone]: { __proto__: null, enumerable: false }, [kDeserialize]: { __proto__: null, enumerable: false },
});

module.exports = { QuotaExceededError };
