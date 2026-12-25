'use strict';
// The reporter test files use when run() started them: framed events for the parent process.
const { frame } = require('internal/test_runner/runner');
module.exports = async function* v8Reporter(source) {
  for await (const event of source) yield frame(event);
};
