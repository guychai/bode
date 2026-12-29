'use strict';
const { SpecReporter, LcovReporter, tap, dot, junit } = require('internal/test_runner/reporters');
const fixed = (value) => ({ __proto__: null, configurable: true, enumerable: true, value });
const given = (value) => ({ __proto__: null, configurable: true, enumerable: true, get() { return value; } });
Object.defineProperties(module.exports, {
  __proto__: null, dot: given(dot), junit: given(junit), spec: fixed(function spec(...args) { return new SpecReporter(...args); }), tap: given(tap),
  lcov: fixed(function lcov(...args) { return new LcovReporter(...args); }),
});
