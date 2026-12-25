'use strict';
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { getArrayBufferOrView, isBytes } = require('internal/crypto/util');
const isKeyObject = () => false, secretBytes = undefined;
function prepareSecretKey(key, encoding, bufferOnly = false) {
  if (typeof key !== 'string' && !isBytes(key)) throw new ERR_INVALID_ARG_TYPE('key', ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView', ...(bufferOnly ? [] : ['string', 'KeyObject', 'CryptoKey'])], key);
  return getArrayBufferOrView(key, 'key', encoding);
}
module.exports = { isKeyObject, secretBytes, prepareSecretKey };
