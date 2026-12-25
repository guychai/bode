'use strict';
const { SpecReporter, LcovReporter, tap, dot, junit } = require('internal/test_runner/reporters');
const ctor = (C) => function(...args) { return new C(...args); };
module.exports = { __proto__: null, dot, junit, spec: ctor(SpecReporter), tap };
let lcov;
Object.defineProperty(module.exports, 'lcov', { __proto__: null, configurable: true, enumerable: true, get() { return (lcov ??= new LcovReporter()); } });
