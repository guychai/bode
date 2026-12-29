'use strict';
// The parser callbacks that clients and servers share, and checks of header text.
const { methods, allMethods, HTTPParser } = require('internal/http_parser');
const { getOption } = require('internal/options');
const FreeList = require('internal/freelist');
const { IncomingMessage, readStart, readStop } = require('_http_incoming');
const { kSeen } = require('internal/http');

const kIncomingMessage = Symbol('IncomingMessage');
const kSkipPendingData = Symbol('SkipPendingData');
const { kOnMessageBegin, kOnHeaders, kOnHeadersComplete, kOnBody, kOnMessageComplete, kOnExecute, kOnTimeout } = HTTPParser;
const maxHeaderPairs = 2000;

/** A part of a long header, or the trailers. */
function onHeaders(headers, url) {
  const room = this.maxHeaderPairs > 0 ? Math.max(0, this.maxHeaderPairs - this._headers.length) : Infinity;
  this._headers.push(...(room >= headers.length ? headers : headers.slice(0, room)));
  this._url += url;
}

/** All headers are there. They and the URL are undefined when onHeaders() was given them. */
function onHeadersComplete(major, minor, headers, method, url, statusCode, statusMessage, upgrade, shouldKeepAlive) {
  const { socket } = this;
  if (headers === undefined) { headers = this._headers; this._headers = []; }
  if (url === undefined) { url = this._url; this._url = ''; }
  const server = socket?.server;
  const msg = this.incoming = new (server?.[kIncomingMessage] || IncomingMessage)(socket);
  msg.httpVersionMajor = major;
  msg.httpVersionMinor = minor;
  msg.httpVersion = major === 1 && minor === 1 ? '1.1' : `${major}.${minor}`;
  msg[kSeen] = this.seen;
  msg.joinDuplicateHeaders = server?.joinDuplicateHeaders || this.joinDuplicateHeaders;
  msg.url = url;
  msg.upgrade = upgrade;
  msg._addHeaderLines(headers, this.maxHeaderPairs > 0 ? Math.min(headers.length, this.maxHeaderPairs) : headers.length);
  if (typeof method === 'number') msg.method = allMethods[method];
  else { msg.statusCode = statusCode; msg.statusMessage = statusMessage; }
  return this.onIncoming(msg, shouldKeepAlive);
}
function onBody(chunk) {
  const msg = this.incoming;
  if (msg === null || msg[kSkipPendingData] || msg._dumped) return;
  if (!msg.push(chunk)) readStop(this.socket);
}
function onMessageComplete() {
  const msg = this.incoming;
  if (msg !== null && !msg[kSkipPendingData]) {
    msg.complete = true;
    if (this._headers.length > 0) {
      msg._addHeaderLines(this._headers, this._headers.length);
      this._headers = [];
      this._url = '';
    }
    msg.push(null);
  }
  readStart(this.socket); // there may be another message
}

const parsers = new FreeList('parsers', 1000, function parsersCb() {
  const parser = new HTTPParser();
  cleanParser(parser);
  parser[kOnHeaders] = onHeaders;
  parser[kOnHeadersComplete] = onHeadersComplete;
  parser[kOnBody] = onBody;
  parser[kOnMessageComplete] = onMessageComplete;
  return parser;
});
function cleanParser(parser) {
  parser._headers = [];
  parser._url = '';
  parser.socket = null;
  parser.incoming = null;
  parser.outgoing = null;
  parser.maxHeaderPairs = maxHeaderPairs;
  parser[kOnMessageBegin] = null;
  parser[kOnExecute] = null;
  parser[kOnTimeout] = null;
  parser._consumed = false;
  parser.onIncoming = null;
  parser.joinDuplicateHeaders = null;
}
/** Gives a parser back and cuts its ties to the request and the socket. */
function freeParser(parser, req, socket) {
  if (parser) {
    if (parser._consumed) parser.unconsume();
    parser.remove();
    cleanParser(parser);
    if (parsers.free(parser) === false) setImmediate((p) => p.close(), parser);
    else parser.free();
  }
  if (req) req.parser = null;
  if (socket) socket.parser = null;
}

const token = /^[\^_`a-zA-Z\-0-9!#$%&'*+.|~]+$/;
// Strict: visible ASCII, spaces, tabs and bytes from 0x80. Lenient, as in the Fetch standard: any byte but NUL, CR and LF.
const strictInvalid = /[^\t\x20-\x7e\x80-\xff]/, lenientInvalid = /[\0\n\r]|[^\0-\xff]/;
// Short texts are looked at here: a regular expression takes longer to start than that.
const shortText = 48;
const isTokenUnit = new Uint8Array(256).map((_, c) => (token.test(String.fromCharCode(c)) ? 1 : 0)), isStrictUnit = new Uint8Array(256).map((_, c) => (strictInvalid.test(String.fromCharCode(c)) ? 0 : 1));
/** Whether `table` has all of `text`, which is not empty. */
function allIn(table, text) {
  for (let i = 0; i < text.length; i++) if (table[text.charCodeAt(i)] !== 1) return false;
  return true;
}
const checkIsHttpToken = (text) => (typeof text === 'string' && text.length <= shortText && text.length > 0 ? allIn(isTokenUnit, text) : token.test(text));
function checkInvalidHeaderChar(text, lenient = false) {
  if (lenient) return lenientInvalid.test(text);
  return typeof text === 'string' && text.length <= shortText ? !allIn(isStrictUnit, text) : strictInvalid.test(text);
}

function prepareError(err, parser, rawPacket) {
  err.rawPacket = rawPacket || parser.getCurrentBuffer();
  if (typeof err.reason === 'string') err.message = `Parse Error: ${err.reason}`;
}

let warned = false;
function isLenient() {
  const insecure = getOption('--insecure-http-parser');
  if (insecure && !warned) {
    warned = true;
    process.emitWarning('Using insecure HTTP parsing');
  }
  return insecure;
}
function calculateLenientFlags(httpValidation, insecureHTTPParser) {
  if (httpValidation === 'relaxed') return HTTPParser.kLenientHeaderValueRelaxed;
  const insecure = httpValidation === undefined ? insecureHTTPParser ?? isLenient() : httpValidation === 'insecure';
  return insecure ? HTTPParser.kLenientAll : HTTPParser.kLenientNone;
}

module.exports = {
  _checkInvalidHeaderChar: checkInvalidHeaderChar, _checkIsHttpToken: checkIsHttpToken,
  chunkExpression: /(?:^|\W)chunked(?:$|\W)/i, continueExpression: /(?:^|\W)100-continue(?:$|\W)/i, CRLF: '\r\n',
  freeParser, methods, parsers, kIncomingMessage, HTTPParser, isLenient, calculateLenientFlags, prepareError, kSkipPendingData,
};
