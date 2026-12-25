'use strict';
const c = require('internal/constants');
module.exports = Object.freeze({ ...c.os.dlopen, ...c.os.errno, ...c.os.priority, ...c.os.signals, ...c.fs, ...c.crypto });
