'use strict';
// Which provider opens the source given to --vfs-load. The last one registered is asked first.
const { validateFunction, validateObject, validateString } = require('internal/validators');
const providers = [{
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
