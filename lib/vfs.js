'use strict';
const { VirtualFileSystem } = require('internal/vfs/file_system');
const { VirtualProvider } = require('internal/vfs/provider');
const { defineLazy } = require('internal/util');

module.exports = {
  create: (provider, options) => new VirtualFileSystem(provider, options),
  vfsBase: require('internal/vfs/router').getVfsRoot,
  registerProvider: (entry) => require('internal/vfs/provider_registry').registerProvider(entry),
  VirtualFileSystem,
  VirtualProvider,
};
defineLazy(module.exports, 'MemoryProvider', () => require('internal/vfs/providers/memory').MemoryProvider);
defineLazy(module.exports, 'ComposableProvider', () => require('internal/vfs/providers/composable').ComposableProvider);
defineLazy(module.exports, 'ZipProvider', () => require('internal/vfs/providers/zip').ZipProvider);
defineLazy(module.exports, 'RealFSProvider', () => require('internal/vfs/providers/real').RealFSProvider);
