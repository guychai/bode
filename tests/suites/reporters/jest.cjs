'use strict';
const path = require('node:path'), write = require('./write.cjs');
module.exports = class {
  onTestResult(test, result) {
    const file = path.relative(process.cwd(), test.path);
    if (result.testExecError) write([file], 'fail', result.testExecError);
    for (const t of result.testResults) write([file, ...t.ancestorTitles, t.title], t.status === 'passed' ? 'pass' : t.status === 'failed' ? 'fail' : 'skip', t.failureMessages?.join('\n') || undefined);
  }
};
