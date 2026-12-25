'use strict';
// Where mounted file systems live: /dev/null/vfs/<id>. Nothing real can exist below /dev/null.
const { posix } = require('path');
const root = '/dev/null/vfs';

/** The id of the layer a path under the root belongs to, or -1. */
function getLayerIdFromPath(path) {
  const m = /^\/(\d+)(?=\/|$)/.exec(path.slice(root.length));
  return m === null ? -1 : +m[1];
}
const isLayerId = (segment) => /^(0|[1-9]\d*)$/.test(segment);
/** A resolved path as seen from inside the mount point. */
const getRelativePath = (path, mountPoint) => `/${posix.relative(mountPoint, path)}`;

module.exports = {
  getVfsRoot: () => root, getNormalizedVfsRoot: () => root, getLayerRoot: (id) => `${root}/${id}`, getLayerIdFromPath, isLayerId, getRelativePath,
};
