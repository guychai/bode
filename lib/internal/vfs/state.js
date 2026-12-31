'use strict';
// What fs and the module loaders look at: `hooks` is null until a virtual file system is mounted,
// so an ordinary program pays one null check per operation.
// `realpathSync` is that of fs, as it was before a program replaced it.
module.exports = { hooks: null, realpathSync: undefined };
