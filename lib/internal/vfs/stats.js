'use strict';
const { makeStats } = require('internal/fs_utils');
const { S_IFDIR, S_IFREG, S_IFLNK } = require('internal/constants').fs;
const kDev = 4085, kBlockSize = 4096;
let nextIno = 1;

const timespec = (ms) => [Math.floor(ms / 1000), Math.round((ms - Math.floor(ms / 1000) * 1000) * 1e6)];
function create(type, defaultMode, size, blocks, o = {}) {
  const now = Date.now();
  const time = (name) => timespec(Number(o[name] ?? now));
  return makeStats([
    kDev, (o.mode ?? defaultMode) | type, o.nlink ?? 1, o.uid ?? process.getuid?.() ?? 0, o.gid ?? process.getgid?.() ?? 0, 0, kBlockSize, o.ino ?? nextIno++,
    size, blocks, ...time('atimeMs'), ...time('mtimeMs'), ...time('ctimeMs'), ...time('birthtimeMs'),
  ], o.bigint);
}
module.exports = {
  newIno: () => nextIno++,
  createFileStats: (size, options) => create(S_IFREG, 0o644, size, Math.ceil(size / 512), options),
  createDirectoryStats: (options) => create(S_IFDIR, 0o755, kBlockSize, 8, options),
  createSymlinkStats: (size, options) => create(S_IFLNK, 0o777, size, Math.ceil(size / 512), options),
  createZeroStats: (options) => makeStats(new Array(18).fill(0), options?.bigint),
};
