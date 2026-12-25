'use strict';
// Node's name for the default resolver, which --expose-internals makes visible.
const { defaultResolve } = require('internal/resolve');
module.exports = { defaultResolve };
