'use strict';
const { test, suite, before, after, beforeEach, afterEach, getTestContext } = require('internal/test_runner/harness');
const { registerAssertion } = require('internal/test_runner/test');

module.exports = test;
Object.assign(module.exports, { after, afterEach, before, beforeEach, describe: suite, getTestContext, it: test, run: (options) => require('internal/test_runner/runner').run(options), suite, test });
const lazy = (name, get) => { let v; Object.defineProperty(module.exports, name, { __proto__: null, configurable: true, enumerable: true, get() { return (v ??= get()); } }); };
lazy('mock', () => new (require('internal/test_runner/mock').MockTracker)());
lazy('snapshot', () => { const { setDefaultSnapshotSerializers, setResolveSnapshotPath } = require('internal/test_runner/snapshot'); return { __proto__: null, setDefaultSnapshotSerializers, setResolveSnapshotPath }; });
lazy('assert', () => ({ __proto__: null, register: registerAssertion }));
