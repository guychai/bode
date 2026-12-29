'use strict';
// Which provider opens the source given to --vfs-load. The last one registered is asked first.
const { validateFunction, validateObject, validateString } = require('internal/validators');
let opened = null; // by canHandle(), which can tell only by opening it
const providers = [{
  name: 'zip',
  canHandle(path, stats) {
    if (!stats.isFile()) return false;
    try { opened = require('internal/zip/archive').ZipFile.openSync(path); return true; } catch { return false; }
  },
  create() { return new (require('internal/vfs/providers/zip').ZipProvider)(opened); },
}, {
  name: 'dir',
  canHandle: (path, stats) => stats.isDirectory(),
  create: (path) => new (require('internal/vfs/providers/real').RealFSProvider)(path),
}];
module.exports = {
  registerProvider(entry) {
    validateObject(entry, 'entry');
    const { name, canHandle, create } = entry;
    validateString(name, 'entry.name');
    validateFunction(canHandle, 'entry.canHandle');
    validateFunction(create, 'entry.create');
    providers.unshift({ name, canHandle, create });
  },
  selectProvider: (path, stats) => providers.find((p) => p.canHandle(path, stats))?.create(path, stats) ?? null,
};
