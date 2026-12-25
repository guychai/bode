'use strict';
// What fs and the module loaders look at: `hooks` is null until a virtual file system is mounted,
// so an ordinary program pays one null check per operation.
module.exports = { hooks: null };
