'use strict';
const { createRunner, declarations, sharedHarness } = require('internal/bench/harness');
// A child of the runner leaves the warning to its parent.
if (process.env.NODE_BENCH_CONTEXT !== 'child' || typeof process.send !== 'function') require('internal/util').emitExperimentalWarning('Benchmarks');
module.exports = Object.assign(declarations.bench, {
  ...declarations, createRunner,
  run: (options) => sharedHarness().run(options),
  runFile: (path, options) => require('internal/bench/cli').runFile(path, options),
});
