'use strict';
// node:sea: what is packed into a single executable application (see internal/sea).
const { codes: { ERR_NOT_IN_SINGLE_EXECUTABLE_APPLICATION, ERR_SINGLE_EXECUTABLE_APPLICATION_ASSET_NOT_FOUND } } = require('internal/errors');
const { validateString } = require('internal/validators');
const { isSea, resource } = require('internal/sea');

/** The bytes of an asset. They are not copied for each call, so nobody should write to them. */
function getRawAsset(key) {
  validateString(key, 'key');
  if (!isSea()) throw new ERR_NOT_IN_SINGLE_EXECUTABLE_APPLICATION();
  const asset = resource().asset(key);
  if (asset === undefined) throw new ERR_SINGLE_EXECUTABLE_APPLICATION_ASSET_NOT_FOUND(key);
  return asset;
}
function getAsset(key, encoding) {
  if (encoding !== undefined) validateString(encoding, 'encoding');
  const asset = getRawAsset(key);
  return encoding === undefined ? asset.slice() : new TextDecoder(encoding).decode(asset);
}
function getAssetAsBlob(key, options) {
  const asset = getRawAsset(key);
  return new Blob([asset], options);
}
function getAssetKeys() {
  if (!isSea()) throw new ERR_NOT_IN_SINGLE_EXECUTABLE_APPLICATION();
  return [...resource().assets.keys()];
}

module.exports = { isSea: function() { return isSea(); }, getAsset, getRawAsset, getAssetAsBlob, getAssetKeys };
Object.defineProperty(module.exports.isSea, 'name', { __proto__: null, value: 'isSea', configurable: true });
