'use strict';
// The errors of undici, which programs tell apart by `code`: they are the `cause` of what fetch() rejects with.

/** Marks a class so that `instanceof` also holds for errors of another copy of undici. */
function known(C, code) {
  const mark = Symbol.for(`undici.error.${code}`);
  Object.defineProperty(C, Symbol.hasInstance, { __proto__: null, value: (e) => Boolean(e) && e[mark] === true, configurable: true });
  Object.defineProperty(C.prototype, mark, { __proto__: null, value: true, configurable: true });
  return C;
}
const UndiciError = known(class UndiciError extends Error {
  constructor(message, options) { super(message, options); this.name = 'UndiciError'; this.code = 'UND_ERR'; }
}, 'UND_ERR');
/** An error class with a name, a code and the message it has if none is given. */
const define = (className, code, text, name = className, Base = UndiciError) => known({ [className]: class extends Base {
  constructor(message, options) { super(message, options); this.name = name; this.message = message || text; this.code = code; }
} }[className], code);

const AbortError = define('AbortError', 'UND_ERR_ABORT', 'The operation was aborted');
class SocketError extends define('SocketError', 'UND_ERR_SOCKET', 'Socket error') { constructor(message, socket) { super(message); this.socket = socket; } }
class HTTPParserError extends Error {
  constructor(message, code, data) { super(message); this.name = 'HTTPParserError'; this.code = code; this.data = data ? data.toString() : undefined; }
}
class Socks5ProxyError extends define('Socks5ProxyError', 'UND_ERR_SOCKS5', 'SOCKS5 proxy error') { constructor(message, code) { super(message); this.code = code; } }
class SecureProxyConnectionError extends define('SecureProxyConnectionError', 'UND_ERR_PRX_TLS', 'Secure Proxy Connection failed') { constructor(cause, message) { super(message, { cause }); } }
class ProxyConnectionError extends define('ProxyConnectionError', 'UND_ERR_PRX_CONN', 'Proxy Connection failed') { constructor(cause, message) { super(message, { cause }); } }

const infoOf = (socket) => { const o = {}; for (const k of ['localAddress', 'localPort', 'remoteAddress', 'remotePort', 'remoteFamily', 'timeout', 'bytesWritten', 'bytesRead']) o[k] = socket[k]; return o; };

module.exports = {
  UndiciError, AbortError, SocketError, Socks5ProxyError, SecureProxyConnectionError, ProxyConnectionError,
  HTTPParserError: known(HTTPParserError, 'UND_ERR_HTTP_PARSER'),
  RequestAbortedError: define('RequestAbortedError', 'UND_ERR_ABORTED', 'Request aborted', 'AbortError', AbortError),
  ConnectTimeoutError: define('ConnectTimeoutError', 'UND_ERR_CONNECT_TIMEOUT', 'Connect Timeout Error'),
  HeadersTimeoutError: define('HeadersTimeoutError', 'UND_ERR_HEADERS_TIMEOUT', 'Headers Timeout Error'),
  HeadersOverflowError: define('HeadersOverflowError', 'UND_ERR_HEADERS_OVERFLOW', 'Headers Overflow Error'),
  BodyTimeoutError: define('BodyTimeoutError', 'UND_ERR_BODY_TIMEOUT', 'Body Timeout Error'),
  InvalidArgumentError: define('InvalidArgumentError', 'UND_ERR_INVALID_ARG', 'Invalid Argument Error'),
  InformationalError: define('InformationalError', 'UND_ERR_INFO', 'Request information'),
  RequestContentLengthMismatchError: define('RequestContentLengthMismatchError', 'UND_ERR_REQ_CONTENT_LENGTH_MISMATCH', 'Request body length does not match content-length header'),
  ResponseContentLengthMismatchError: define('ResponseContentLengthMismatchError', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH', 'Response body length does not match content-length header'),
  ResponseExceededMaxSizeError: define('ResponseExceededMaxSizeError', 'UND_ERR_RES_EXCEEDED_MAX_SIZE', 'Response content exceeded max size'),
  ClientDestroyedError: define('ClientDestroyedError', 'UND_ERR_DESTROYED', 'The client is destroyed'),
  ClientClosedError: define('ClientClosedError', 'UND_ERR_CLOSED', 'The client is closed'),
  MaxOriginsReachedError: define('MaxOriginsReachedError', 'UND_ERR_MAX_ORIGINS_REACHED', 'Maximum allowed origins reached'),
  NotSupportedError: define('NotSupportedError', 'UND_ERR_NOT_SUPPORTED', 'Not supported error'),
  /** A SocketError that says which connection it was. */
  socketError: (message, socket) => new SocketError(message, infoOf(socket)),
};
