'use strict';
// Node's names for the default resolver and a part of it, which --expose-internals makes visible.
const { defaultResolve, resolveMain } = require('internal/resolve');
const { URL, fileURLToPath } = require('internal/url');

/** LEGACY_MAIN_RESOLVE: the entry point of a package without "exports". */
function legacyMainResolve(packageJSONUrl, { main }, base) {
  if (!(packageJSONUrl instanceof URL)) throw new (require('internal/errors').codes.ERR_INTERNAL_ASSERTION)();
  return resolveMain(fileURLToPath(new URL('.', packageJSONUrl)), main ?? undefined, base);
}
module.exports = { defaultResolve, legacyMainResolve };
