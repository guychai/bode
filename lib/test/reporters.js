'use strict';
const { SpecReporter, LcovReporter, tap, dot, junit } = require('internal/test_runner/reporters');
const ctor = (C) => function(...args) { return new C(...args); };
module.exports = { __proto__: null, dot, junit, lcov: ctor(LcovReporter), spec: ctor(SpecReporter), tap };
