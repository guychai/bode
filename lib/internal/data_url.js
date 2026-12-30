'use strict';
// data: URLs, as the Fetch standard reads them.
const { basicParse, serializePath } = require('internal/url');
const { MIMEType } = require('internal/mime');

/** Percent-decodes to bytes; percentDecode() gives text, so it cannot be used for binary data. */
const percentBytes = (s) => Buffer.from(s.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');

/** { type, body } of a data: URL, the type a MIMEType, or null if it is malformed. */
function parseDataURL(url) {
  const text = serializePath(basicParse(url.href)) + url.search, comma = text.indexOf(',');
  if (comma === -1) return null;
  let type = text.slice(0, comma).trim(), body = percentBytes(text.slice(comma + 1));
  const encoded = /; *base64$/i.exec(type);
  if (encoded) {
    type = type.slice(0, encoded.index);
    const s = body.latin1Slice().replace(/[\t\n\f\r ]/g, '');
    const { length } = s, equal = s.indexOf('='), n = equal === -1 ? length : equal; // how much comes before the padding
    if (length - n > 2 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s) || n % 4 === 1 || (n < length && length % 4 !== 0)) return null;
    body = Buffer.from(s, 'base64');
  }
  if (type.startsWith(';')) type = `text/plain${type}`;
  try { type = new MIMEType(type); } catch { type = new MIMEType('text/plain;charset=US-ASCII'); }
  return { type, body };
}

const scripts = /^(?:application\/(?:x-)?(?:ecma|java)script|text\/(?:(?:x-)?(?:ecma|java)script|javascript1\.[0-5]|jscript|livescript))$/;
/** Whether a MIME type names JavaScript. */
function isJavaScript(type) {
  try { return scripts.test(new MIMEType(type).essence); } catch { return false; }
}

module.exports = { parseDataURL, isJavaScript };
