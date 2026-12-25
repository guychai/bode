'use strict';
const { json, SpecReporter } = require('internal/bench/reporters');
require('internal/util').emitExperimentalWarning('Benchmarks');
module.exports = { json, spec: function spec(...args) { return new SpecReporter(...args); } };
