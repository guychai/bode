'use strict';
// What Node's tests require with --expose-internals.
process.emitWarning('These APIs are for internal testing only. Do not use them.', 'internal/test/binding');
module.exports = { ...require('internal/bindings'), get primordials() { return require('internal/test/primordials'); } };
