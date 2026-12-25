'use strict';
// The require() function of a CommonJS module. The file has the name it has in Node because it shows
// in stack traces.
const { Module, resolveForCJS } = require('internal/modules/cjs/loader');
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { validateString } = require('internal/validators');
const { setOwnProperty } = require('internal/util');

function makeRequire(mod) {
  if (!(mod instanceof Module)) throw new ERR_INVALID_ARG_TYPE('mod', 'Module', mod);
  const require = function require(path) { return mod.require(path); };
  require.resolve = function resolve(request, options) {
    validateString(request, 'request');
    const { filename, url } = resolveForCJS(request, mod, false, { __proto__: null, forResolve: options ?? {} });
    return url === request && request.startsWith('node:') ? url : filename;
  };
  require.resolve.paths = function paths(request) { validateString(request, 'request'); return Module._resolveLookupPaths(request, mod); };
  setOwnProperty(require, 'main', process.mainModule);
  require.extensions = Module._extensions;
  require.cache = Module._cache;
  return require;
}

module.exports = { makeRequire };
