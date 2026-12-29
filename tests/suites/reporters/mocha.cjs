'use strict';
const write = require('./write.cjs');
module.exports = function (runner) {
  runner.on('pass', (t) => write(t.titlePath(), 'pass'));
  runner.on('pending', (t) => write(t.titlePath(), 'skip'));
  runner.on('fail', (t, e) => write(t.titlePath(), 'fail', e));
};
