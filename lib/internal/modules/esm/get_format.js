'use strict';
// What Node's module of this name offers to those who use --expose-internals.
const { defaultFormat } = require('internal/modules/esm/loader');

/** path.extname() for the path of a URL, without decoding it. */
function extname({ pathname }) {
  const name = pathname.slice(pathname.lastIndexOf('/') + 1), at = name.lastIndexOf('.');
  return at <= 0 ? '' : name.slice(at);
}
module.exports = { extname, defaultGetFormat: (url, context) => defaultFormat(url, context) };
