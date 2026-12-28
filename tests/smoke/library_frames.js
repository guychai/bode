'use strict';
// The lines of Node's library in the stack of a CommonJS program and of a timer: they are in most stacks that people see.
const assert = require('node:assert');
const lines = (e) => e.stack.split('\n').slice(1).map((l) => (l.includes('(') ? /at (.*) \(/.exec(l)[1] : l.trim().replace(/:\d+:\d+$/, '')));

Error.stackTraceLimit = 20;
assert.deepStrictEqual(lines(new Error('x')), ['Object.<anonymous>', 'Module._compile', 'Object..js', 'Module.load', 'Module._load', 'wrapModuleLoad', 'Module.executeUserEntryPoint [as runMain]',
  'at node:internal/main/run_main_module']);
setTimeout(() => assert.deepStrictEqual(lines(new Error('x')), ['Timeout._onTimeout', 'listOnTimeout', 'process.processTimers']), 1);
