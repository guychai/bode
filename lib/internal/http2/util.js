'use strict';
// Header lists, settings and options on their way between http2's users and the engine. Follows Node's
// lib/internal/http2/util.js.
const { _checkIsHttpToken: checkIsHttpToken } = require('_http_common');
const binding = require('internal/http2/binding');
const {
  codes: {
    ERR_HTTP2_CONNECT_AUTHORITY, ERR_HTTP2_CONNECT_PATH, ERR_HTTP2_CONNECT_SCHEME, ERR_HTTP2_HEADER_SINGLE_VALUE, ERR_HTTP2_INVALID_CONNECTION_HEADERS, ERR_HTTP2_INVALID_PSEUDOHEADER,
    ERR_HTTP2_INVALID_SETTING_VALUE, ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS, ERR_INVALID_ARG_TYPE, ERR_INVALID_HTTP_TOKEN,
  },
  formatMessage, hideStackFrames,
} = require('internal/errors');

const kAuthority = Symbol('authority'), kSensitiveHeaders = Symbol('sensitiveHeaders'), kStrictSingleValueFields = Symbol('strictSingleValueFields'), kSocket = Symbol('socket');
const kProtocol = Symbol('protocol'), kProxySocket = Symbol('proxySocket'), kRequest = Symbol('request'), kConsumeInbound = Symbol('consumeInbound'), kIncomplete = Symbol('incomplete');

const kValidPseudoHeaders = new Set([':status', ':method', ':authority', ':scheme', ':path', ':protocol']);
/** Fields that may come once only. */
const kSingleValueFields = new Set([
  ...kValidPseudoHeaders, 'access-control-allow-credentials', 'access-control-max-age', 'access-control-request-method', 'age', 'authorization', 'content-language', 'content-length',
  'content-location', 'content-md5', 'content-range', 'content-type', 'date', 'dnt', 'etag', 'expires', 'from', 'host', 'if-match', 'if-modified-since', 'if-none-match', 'if-range',
  'if-unmodified-since', 'last-modified', 'location', 'max-forwards', 'proxy-authorization', 'range', 'referer', 'retry-after', 'tk', 'upgrade-insecure-requests', 'user-agent', 'x-content-type-options',
]);
const kConnectionFields = new Set(['connection', 'upgrade', 'http2-settings', 'keep-alive', 'proxy-connection', 'transfer-encoding']);
const kNoPayloadMethods = new Set(['DELETE', 'GET', 'HEAD']);

function getQueuedDataSize(stream) {
  const size = stream.readableLength;
  return stream.readableEncoding === null ? size : size * 3 + 3;
}

// ---- options and settings

const { settingsBuffer, optionsBuffer, sessionState, streamState } = binding;
const MAX_ADDITIONAL_SETTINGS = 10;
const FLAGS = 7, COUNT = 8; // in settingsBuffer; the user's own settings follow as pairs
const T_TABLE = 0, T_PUSH = 1, T_WINDOW = 2, T_FRAME = 3, T_STREAMS = 4, T_HEADERS = 5, T_CONNECT = 6;

// In the order of optionsBuffer, with the smallest value taken.
const optionNames = [
  ['maxDeflateDynamicTableSize'], ['maxReservedRemoteStreams'], ['maxSendHeaderBlockLength'], ['peerMaxConcurrentStreams'], ['paddingStrategy'], ['maxHeaderListPairs'], ['maxOutstandingPings'],
  ['maxOutstandingSettings', 1], ['maxSessionMemory', 1], ['maxSettings', 1], ['streamResetRate', 1], ['streamResetBurst', 1], null, ['connectionWindowSize'],
];
function updateOptionsBuffer(options) {
  let flags = 0;
  for (let i = 0; i < optionNames.length; i++) {
    if (optionNames[i] === null) {
      const strict = options.strictFieldWhitespaceValidation;
      if (typeof strict === 'boolean') { flags |= 1 << i; optionsBuffer[i] = strict ? 0 : 1; }
      continue;
    }
    const [name, least] = optionNames[i], value = options[name];
    if (typeof value === 'number') { flags |= 1 << i; optionsBuffer[i] = least === undefined ? value : Math.max(least, value); }
  }
  optionsBuffer[14] = flags;
}

function customSettings() {
  const custom = {};
  for (let i = 0; i < settingsBuffer[COUNT]; i++) custom[settingsBuffer[COUNT + 1 + 2 * i]] = settingsBuffer[COUNT + 2 + 2 * i];
  return custom;
}
function getDefaultSettings() {
  settingsBuffer[FLAGS] = settingsBuffer[COUNT] = 0;
  binding.refreshDefaultSettings();
  const holder = { __proto__: null }, flags = settingsBuffer[FLAGS], has = (i) => (flags & (1 << i)) !== 0;
  if (has(T_TABLE)) holder.headerTableSize = settingsBuffer[T_TABLE];
  if (has(T_PUSH)) holder.enablePush = settingsBuffer[T_PUSH] === 1;
  if (has(T_WINDOW)) holder.initialWindowSize = settingsBuffer[T_WINDOW];
  if (has(T_FRAME)) holder.maxFrameSize = settingsBuffer[T_FRAME];
  if (has(T_STREAMS)) holder.maxConcurrentStreams = settingsBuffer[T_STREAMS];
  if (has(T_HEADERS)) holder.maxHeaderListSize = holder.maxHeaderSize = settingsBuffer[T_HEADERS];
  if (has(T_CONNECT)) holder.enableConnectProtocol = settingsBuffer[T_CONNECT] === 1;
  if (settingsBuffer[COUNT] > 0) holder.customSettings = customSettings();
  return holder;
}
/** The settings in effect for one side of a session's handle. */
function getSettings(handle, remote) {
  if (remote) handle.remoteSettings(); else handle.localSettings();
  const b = settingsBuffer;
  const settings = {
    headerTableSize: b[T_TABLE], enablePush: b[T_PUSH] !== 0, initialWindowSize: b[T_WINDOW], maxFrameSize: b[T_FRAME], maxConcurrentStreams: b[T_STREAMS],
    maxHeaderListSize: b[T_HEADERS], maxHeaderSize: b[T_HEADERS], enableConnectProtocol: b[T_CONNECT] !== 0,
  };
  if (b[COUNT] > 0) settings.customSettings = customSettings();
  return settings;
}

function updateSettingsBuffer(settings) {
  let flags = 0, count = 0;
  const set = (at, value) => { flags |= 1 << at; settingsBuffer[at] = value; };
  const custom = settings.customSettings;
  if (typeof custom === 'object') {
    for (const key in custom) {
      const value = custom[key];
      if (typeof value !== 'number') continue;
      const id = Number(key);
      if (!(id > 0 && id <= 0xffff)) throw new ERR_HTTP2_INVALID_SETTING_VALUE.RangeError('Range Error', id, 0, 0xffff);
      if (!(value > 0 && value <= 0xffffffff)) throw new ERR_HTTP2_INVALID_SETTING_VALUE.RangeError('Range Error', value, 0, 0xffffffff);
      if (id < FLAGS && Number.isInteger(id)) { set(id, value); continue; }
      let i = 0;
      while (i < count && settingsBuffer[COUNT + 1 + 2 * i] !== id) i++;
      if (i === count) {
        if (count === MAX_ADDITIONAL_SETTINGS) throw new ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS();
        settingsBuffer[COUNT + 1 + 2 * count++] = id;
      }
      settingsBuffer[COUNT + 2 + 2 * i] = value;
    }
  }
  settingsBuffer[COUNT] = count;
  if (typeof settings.headerTableSize === 'number') set(T_TABLE, settings.headerTableSize);
  if (typeof settings.maxConcurrentStreams === 'number') set(T_STREAMS, settings.maxConcurrentStreams);
  if (typeof settings.initialWindowSize === 'number') set(T_WINDOW, settings.initialWindowSize);
  if (typeof settings.maxFrameSize === 'number') set(T_FRAME, settings.maxFrameSize);
  const { maxHeaderSize, maxHeaderListSize } = settings;
  if (typeof maxHeaderListSize === 'number' || typeof maxHeaderSize === 'number') {
    if (maxHeaderSize !== undefined && maxHeaderSize !== maxHeaderListSize) {
      process.emitWarning('settings.maxHeaderSize overwrite settings.maxHeaderListSize');
      set(T_HEADERS, maxHeaderSize);
    } else set(T_HEADERS, maxHeaderListSize);
  }
  if (typeof settings.enablePush === 'boolean') set(T_PUSH, Number(settings.enablePush));
  if (typeof settings.enableConnectProtocol === 'boolean') set(T_CONNECT, Number(settings.enableConnectProtocol));
  settingsBuffer[FLAGS] = flags;
}
/** The identifiers of the settings a session should report when the other side sends them. */
function remoteCustomSettingsToBuffer(ids) {
  if (ids.length > MAX_ADDITIONAL_SETTINGS) throw new ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS();
  ids.forEach((id, i) => {
    if (!(typeof id === 'number' && id <= 0xffff && id >= 0)) throw new ERR_HTTP2_INVALID_SETTING_VALUE.RangeError('Range Error', id, 0, 0xffff);
    settingsBuffer[COUNT + 1 + 2 * i] = id;
  });
  settingsBuffer[COUNT] = ids.length;
}

function getSessionState(handle) {
  handle.refreshState();
  const [effectiveLocalWindowSize, effectiveRecvDataLength, nextStreamID, localWindowSize, lastProcStreamID, remoteWindowSize, outboundQueueSize, deflateDynamicTableSize, inflateDynamicTableSize] = sessionState;
  return { effectiveLocalWindowSize, effectiveRecvDataLength, nextStreamID, localWindowSize, lastProcStreamID, remoteWindowSize, outboundQueueSize, deflateDynamicTableSize, inflateDynamicTableSize };
}
function getStreamState(handle) {
  handle.refreshState();
  const [state, weight, sumDependencyWeight, localClose, remoteClose, localWindowSize] = streamState;
  return { state, weight, sumDependencyWeight, localClose, remoteClose, localWindowSize };
}

// ---- header lists

const assertValidPseudoHeader = hideStackFrames((key) => { if (!kValidPseudoHeaders.has(key)) throw new ERR_HTTP2_INVALID_PSEUDOHEADER(key); });
const assertValidPseudoHeaderResponse = hideStackFrames((key) => { if (key !== ':status') throw new ERR_HTTP2_INVALID_PSEUDOHEADER(key); });
const assertValidPseudoHeaderTrailer = hideStackFrames((key) => { throw new ERR_HTTP2_INVALID_PSEUDOHEADER(key); });

/** [text, count] for the engine: "name\0value\0flag" of each field, pseudo-headers first. Takes an object or a flat array. */
function buildNgHeaderString(source, checkPseudoHeader, strictSingleValueFields) {
  let pseudo = '', rest = '', count = 0, singles;
  const sensitive = source[kSensitiveHeaders];
  const neverIndex = sensitive === undefined || sensitive === null || sensitive.length === 0 ? undefined : sensitive.map((v) => v.toLowerCase());
  const add = (key, value) => {
    key = key.toLowerCase();
    const single = kSingleValueFields.has(key), strict = strictSingleValueFields && single;
    let many = Array.isArray(value);
    if (many) {
      if (value.length === 0) return;
      if (value.length === 1) { value = String(value[0]); many = false; } else if (strict) throw new ERR_HTTP2_HEADER_SINGLE_VALUE(key);
    } else value = String(value);
    if (strict) {
      if (singles === undefined) singles = [key];
      else if (singles.includes(key)) throw new ERR_HTTP2_HEADER_SINGLE_VALUE(key);
      else singles.push(key);
    }
    const flag = neverIndex !== undefined && neverIndex.includes(key) ? '\x01' : '\0';
    if (key[0] === ':') {
      const err = checkPseudoHeader(key);
      if (err !== undefined) throw err;
      pseudo += `${key}\0${value}\0${flag}`;
      count++;
      return;
    }
    if (!single) {
      if (!checkIsHttpToken(key)) throw new ERR_INVALID_HTTP_TOKEN('Header name', key);
      if (kConnectionFields.has(key) || (key === 'te' && value !== 'trailers')) throw new ERR_HTTP2_INVALID_CONNECTION_HEADERS(key);
    }
    if (many) for (const v of value) rest += `${key}\0${v}\0${flag}`;
    else rest += `${key}\0${value}\0${flag}`;
    count += many ? value.length : 1;
  };
  if (Array.isArray(source)) {
    for (let i = 0; i < source.length; i += 2) if (source[i + 1] !== undefined && source[i] !== '') add(source[i], source[i + 1]);
  } else {
    const keys = Object.keys(source);
    for (let i = 0; i < keys.length; i++) { const value = source[keys[i]]; if (value !== undefined && keys[i] !== '') add(keys[i], value); }
  }
  return [pseudo + rest, count];
}

function checkConnect(authority, scheme, path) {
  if (authority === undefined) throw new ERR_HTTP2_CONNECT_AUTHORITY();
  if (scheme !== undefined) throw new ERR_HTTP2_CONNECT_SCHEME();
  if (path !== undefined) throw new ERR_HTTP2_CONNECT_PATH();
}
/** The headers of a request given as a flat array, with the pseudo-headers that are missing put in front. */
function prepareRequestHeadersArray(headers, session) {
  const given = { __proto__: null };
  for (let i = 0; i < headers.length; i += 2) if (headers[i][0] === ':') given[headers[i].toLowerCase()] = headers[i + 1];
  let { ':method': method, ':scheme': scheme, ':authority': authority } = given;
  const missing = [];
  if (method === undefined) missing.push(':method', method = 'GET');
  if (method !== 'CONNECT' || given[':protocol'] !== undefined) {
    if (authority === undefined && headers.host === undefined) missing.push(':authority', authority = session[kAuthority]);
    if (scheme === undefined) missing.push(':scheme', scheme = session[kProtocol].slice(0, -1));
    if (given[':path'] === undefined) missing.push(':path', '/');
  } else checkConnect(authority, scheme, given[':path']);
  const rawHeaders = missing.length > 0 ? missing.concat(headers) : headers;
  if (headers[kSensitiveHeaders] !== undefined) rawHeaders[kSensitiveHeaders] = headers[kSensitiveHeaders];
  return { rawHeaders, headersList: buildNgHeaderString(rawHeaders, assertValidPseudoHeader, session[kStrictSingleValueFields]), scheme, authority: authority ?? headers.host, method };
}
/** The same for headers in an object. */
function prepareRequestHeadersObject(headers, session) {
  const headersObject = Object.assign({ __proto__: null }, headers);
  if (headersObject[':method'] === undefined) headersObject[':method'] = 'GET';
  if (headersObject[':method'] !== 'CONNECT' || headersObject[':protocol'] !== undefined) {
    if (getAuthority(headersObject) === undefined) headersObject[':authority'] = session[kAuthority];
    if (headersObject[':scheme'] === undefined) headersObject[':scheme'] = session[kProtocol].slice(0, -1);
    if (headersObject[':path'] === undefined) headersObject[':path'] = '/';
  } else checkConnect(headersObject[':authority'], headersObject[':scheme'], headersObject[':path']);
  const headersList = buildNgHeaderString(headersObject, assertValidPseudoHeader, session[kStrictSingleValueFields]);
  return { headersObject, headersList, scheme: headersObject[':scheme'], authority: getAuthority(headersObject), method: headersObject[':method'] };
}

/** An object with the fields of a flat list; those that come more than once are joined. */
function toHeaderObject(headers, sensitiveHeaders) {
  const obj = { __proto__: null };
  for (let n = 0; n < headers.length; n += 2) {
    const name = headers[n], value = name === ':status' ? headers[n + 1] | 0 : headers[n + 1], existing = obj[name];
    if (existing === undefined) obj[name] = name === 'set-cookie' ? [value] : value;
    else if (name === 'set-cookie') existing.push(value);
    else if (!kSingleValueFields.has(name)) obj[name] = name === 'cookie' ? `${existing}; ${value}` : `${existing}, ${value}`;
  }
  obj[kSensitiveHeaders] = sensitiveHeaders;
  return obj;
}

/** An error of the protocol, by nghttp2's numbers and words. */
class NghttpError extends Error {
  constructor(integerCode, customErrorCode) {
    super(customErrorCode ? formatMessage(customErrorCode, [], null) : binding.nghttp2ErrorString(integerCode));
    this.code = customErrorCode || 'ERR_HTTP2_ERROR';
    this.errno = integerCode;
    // the stack shows the code
    Object.defineProperty(this, 'name', { __proto__: null, value: `Error [${this.code}]`, configurable: true });
    Error.captureStackTrace(this, NghttpError);
    delete this.name;
  }
  toString() { return `${this.name} [${this.code}]: ${this.message}`; }
}

const assertIsObject = hideStackFrames((value, name, types) => {
  if (value !== undefined && (value === null || typeof value !== 'object' || Array.isArray(value))) throw new ERR_INVALID_ARG_TYPE(name, types || 'Object', value);
});
const assertIsArray = hideStackFrames((value, name, types) => { if (value !== undefined && !Array.isArray(value)) throw new ERR_INVALID_ARG_TYPE(name, types || 'Array', value); });
const assertWithinRange = hideStackFrames((name, value, min = 0, max = Infinity) => {
  if (value !== undefined && (typeof value !== 'number' || value < min || value > max)) throw new ERR_HTTP2_INVALID_SETTING_VALUE.RangeError(name, value, min, max);
});

const isPayloadMeaningless = (method) => kNoPayloadMethods.has(method);
const sessionName = (type) => (type === 1 ? 'client' : type === 0 ? 'server' : '<invalid>');
/** Host stands in for :authority, as in requests that were HTTP/1 before. */
const getAuthority = (headers) => (headers[':authority'] !== undefined ? headers[':authority'] : headers.host);

module.exports = {
  assertIsObject, assertIsArray, assertValidPseudoHeader, assertValidPseudoHeaderResponse, assertValidPseudoHeaderTrailer, assertWithinRange, buildNgHeaderString, getAuthority, getDefaultSettings,
  getQueuedDataSize, getSessionState, getSettings, getStreamState, isPayloadMeaningless, kAuthority, kSensitiveHeaders, kStrictSingleValueFields, kSocket, kProtocol, kIncomplete, kProxySocket, kRequest,
  kConsumeInbound, MAX_ADDITIONAL_SETTINGS, NghttpError, prepareRequestHeadersArray, prepareRequestHeadersObject, remoteCustomSettingsToBuffer, sessionName, toHeaderObject, updateOptionsBuffer, updateSettingsBuffer,
};
