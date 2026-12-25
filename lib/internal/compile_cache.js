'use strict';
const constants = Object.freeze({ __proto__: null, compileCacheStatus: Object.freeze({ __proto__: null, FAILED: 0, ENABLED: 1, ALREADY_ENABLED: 2, DISABLED: 3 }) });
module.exports = { constants, enableCompileCache: () => ({ status: 3 }), getCompileCacheDir: () => undefined, flushCompileCache() {} };
