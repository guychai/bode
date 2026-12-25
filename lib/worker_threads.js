'use strict';
// Only the main-thread view so far; workers themselves are not implemented.
const env = new Map();
module.exports = {
  isInternalThread: false, isMainThread: true, threadId: 0, threadName: '', parentPort: null, workerData: null, resourceLimits: {}, SHARE_ENV: Symbol.for('nodejs.worker_threads.SHARE_ENV'),
  setEnvironmentData(key, value) { if (value === undefined) env.delete(key); else env.set(key, value); }, getEnvironmentData: (key) => env.get(key),
  markAsUntransferable() {}, isMarkedAsUntransferable: () => false, markAsUncloneable() {},
  Worker: class Worker { constructor() { throw new (require('internal/errors').codes.ERR_FEATURE_UNAVAILABLE_ON_PLATFORM)('Worker'); } },
};
