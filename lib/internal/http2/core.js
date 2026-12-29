'use strict';
// Sessions, streams and servers of node:http2, on top of internal/http2/binding. The order of steps, checks and
// messages follows Node's lib/internal/http2/core.js.
const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const net = require('net');
const { Duplex } = require('stream');
const { setImmediate, setTimeout, clearTimeout } = require('timers');
const { AsyncResource } = require('async_hooks');
const dc = require('diagnostics_channel');
const { debuglog } = require('util');
const { URL } = require('internal/url');
const { format } = require('internal/inspect');
const { customInspectSymbol: kInspect, deprecate, kEmptyObject, promisify } = require('internal/util');
const loop = require('internal/loop');
const { AsyncWrap, defaultTriggerAsyncIdScope } = require('internal/async_hooks');
const { kTimeout, getTimerDuration, setUnrefTimeout } = require('internal/timers');
const { StreamHandle, EOF } = require('internal/stream_handle');
const { FileHandle } = require('internal/fs/promises');
const { utcDate } = require('internal/http');
const { Server: HttpServer, STATUS_CODES, httpServerPreClose, setupConnectionsTracking, storeHTTPOptions, _connectionListener: httpConnectionListener } = require('_http_server');
const {
  AbortError, ErrnoException, aggregateTwoErrors, hideStackFrames,
  codes: {
    ERR_HTTP2_ALTSVC_INVALID_ORIGIN, ERR_HTTP2_ALTSVC_LENGTH, ERR_HTTP2_GOAWAY_SESSION, ERR_HTTP2_HEADERS_AFTER_RESPOND, ERR_HTTP2_HEADERS_SENT, ERR_HTTP2_INVALID_INFO_STATUS, ERR_HTTP2_INVALID_ORIGIN,
    ERR_HTTP2_INVALID_PACKED_SETTINGS_LENGTH, ERR_HTTP2_INVALID_SESSION, ERR_HTTP2_INVALID_SETTING_VALUE, ERR_HTTP2_INVALID_STREAM, ERR_HTTP2_MAX_PENDING_SETTINGS_ACK, ERR_HTTP2_NESTED_PUSH,
    ERR_HTTP2_NO_MEM, ERR_HTTP2_NO_SOCKET_MANIPULATION, ERR_HTTP2_ORIGIN_LENGTH, ERR_HTTP2_OUT_OF_STREAMS, ERR_HTTP2_PAYLOAD_FORBIDDEN, ERR_HTTP2_PING_CANCEL, ERR_HTTP2_PING_LENGTH,
    ERR_HTTP2_PUSH_DISABLED, ERR_HTTP2_SEND_FILE, ERR_HTTP2_SEND_FILE_NOSEEK, ERR_HTTP2_SESSION_ERROR, ERR_HTTP2_SETTINGS_CANCEL, ERR_HTTP2_SOCKET_BOUND, ERR_HTTP2_SOCKET_UNBOUND,
    ERR_HTTP2_STATUS_101, ERR_HTTP2_STATUS_INVALID, ERR_HTTP2_STREAM_CANCEL, ERR_HTTP2_STREAM_ERROR, ERR_HTTP2_STREAM_SELF_DEPENDENCY, ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS, ERR_HTTP2_TOO_MANY_ORIGINS,
    ERR_HTTP2_TRAILERS_ALREADY_SENT, ERR_HTTP2_TRAILERS_NOT_READY, ERR_HTTP2_UNSUPPORTED_PROTOCOL, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_CHAR, ERR_OUT_OF_RANGE, ERR_SOCKET_CLOSED,
  },
} = require('internal/errors');
const { isUint32, validateAbortSignal, validateBoolean, validateBuffer, validateFunction, validateInt32, validateInteger, validateNumber, validateString, validateUint32 } = require('internal/validators');
const { Http2ServerRequest, Http2ServerResponse, onServerStream } = require('internal/http2/compat');
const {
  assertIsObject, assertIsArray, assertValidPseudoHeader, assertValidPseudoHeaderResponse, assertValidPseudoHeaderTrailer, assertWithinRange, buildNgHeaderString, getAuthority, getDefaultSettings,
  getQueuedDataSize, getSessionState, getSettings, getStreamState, isPayloadMeaningless, kAuthority, kSensitiveHeaders, kStrictSingleValueFields, kSocket, kRequest, kConsumeInbound, kIncomplete,
  kProtocol, kProxySocket, MAX_ADDITIONAL_SETTINGS, NghttpError, prepareRequestHeadersArray, prepareRequestHeadersObject, remoteCustomSettingsToBuffer, sessionName, toHeaderObject,
  updateOptionsBuffer, updateSettingsBuffer,
} = require('internal/http2/util');
const binding = require('internal/http2/binding');
const { kOwner } = binding;
const { constants, nameForErrorCode } = binding;

const channel = (name) => dc.channel(`http2.${name}`);
const clientCreated = channel('client.stream.created'), clientStart = channel('client.stream.start'), clientError = channel('client.stream.error'), clientBodyChunk = channel('client.stream.bodyChunkSent');
const clientBodySent = channel('client.stream.bodySent'), clientFinish = channel('client.stream.finish'), clientClose = channel('client.stream.close');
const serverCreated = channel('server.stream.created'), serverStart = channel('server.stream.start'), serverError = channel('server.stream.error'), serverFinish = channel('server.stream.finish');
const serverClose = channel('server.stream.close');

let debug = debuglog('http2', (fn) => { debug = fn; });
const debugEnabled = debug.enabled;
function debugStream(id, type, message, ...args) { if (debugEnabled) debug(`Http2Stream %s [Http2Session %s]: ${message}`, id, sessionName(type), ...args); }
function debugStreamObj(stream, message, ...args) { if (debugEnabled) debugStream(stream[kID], stream[kSession]?.[kType], message, ...args); }
function debugSession(type, message, ...args) { if (debugEnabled) debug(`Http2Session %s: ${message}`, sessionName(type), ...args); }
function debugSessionObj(session, message, ...args) { if (debugEnabled) debugSession(session[kType], message, ...args); }

const kMaxFrameSize = 2 ** 24 - 1, kMaxInt = 2 ** 32 - 1, kMaxInitialWindowSize = 2 ** 31 - 1, kMaxStreams = 2 ** 32 - 1, kMaxALTSVC = 2 ** 14 - 2;
const kQuotedString = /^[\x09\x20-\x5b\x5d-\x7e\x80-\xff]*$/;

const kAfterAsyncWrite = Symbol('kAfterAsyncWrite'), kHandle = Symbol('kHandle'), kMaybeDestroy = Symbol('kMaybeDestroy'), kUpdateTimer = Symbol('kUpdateTimer'), kSession = Symbol('kSession');
const kBoundSession = Symbol('kBoundSession'), kAlpnProtocol = Symbol('alpnProtocol'), kEncrypted = Symbol('encrypted'), kID = Symbol('id'), kInit = Symbol('init');
const kInfoHeaders = Symbol('sent-info-headers'), kLocalSettings = Symbol('local-settings'), kNativeFields = Symbol('kNativeFields'), kMaxOriginSetSize = Symbol('max-ORIGIN-set-size');
const kOptions = Symbol('options'), kOrigin = Symbol('origin'), kPendingRequestCalls = Symbol('kPendingRequestCalls'), kProceed = Symbol('proceed');
const kRemoteSettings = Symbol('remote-settings'), kRequestAsyncResource = Symbol('requestAsyncResource'), kSentHeaders = Symbol('sent-headers'), kRawHeaders = Symbol('raw-headers');
const kSentTrailers = Symbol('sent-trailers'), kServer = Symbol('server'), kState = Symbol('state'), kType = Symbol('type'), kWriteGeneric = Symbol('write-generic'), kSessions = Symbol('sessions');

const {
  kBitfield, kSessionPriorityListenerCount, kSessionFrameErrorListenerCount, kSessionMaxInvalidFrames, kSessionMaxRejectedStreams, kSessionUint8FieldCount, kSessionHasRemoteSettingsListeners,
  kSessionRemoteSettingsIsUpToDate, kSessionHasPingListeners, kSessionHasAltsvcListeners,
} = binding;
const {
  NGHTTP2_CANCEL, NGHTTP2_REFUSED_STREAM, NGHTTP2_DEFAULT_WEIGHT, NGHTTP2_FLAG_END_STREAM, NGHTTP2_HCAT_PUSH_RESPONSE, NGHTTP2_HCAT_RESPONSE, NGHTTP2_INTERNAL_ERROR, NGHTTP2_NO_ERROR,
  NGHTTP2_SESSION_CLIENT, NGHTTP2_SESSION_SERVER, NGHTTP2_ERR_STREAM_ID_NOT_AVAILABLE, NGHTTP2_ERR_INVALID_ARGUMENT, NGHTTP2_ERR_STREAM_CLOSED, NGHTTP2_ERR_NOMEM, STREAM_OPTION_EMPTY_PAYLOAD,
  STREAM_OPTION_GET_TRAILERS,
} = constants;

const STREAM_READY = 0x1, STREAM_CLOSED = 0x2, STREAM_HEADERS_SENT = 0x4, STREAM_HEAD_REQUEST = 0x8, STREAM_ABORTED = 0x10, STREAM_HAS_TRAILERS = 0x20, STREAM_RST_DEFERRED = 0x40;
const SESSION_READY = 0x1, SESSION_CLOSED = 0x2, SESSION_DESTROYED = 0x4;
const kNoRstStream = 0, kSubmitRstStream = 1, kForceRstStream = 2;

function emit(self, ...args) { Reflect.apply(self.emit, self, args); }
/** The origin of a URL in its serialized form. */
const originOf = (url) => new URL(url).origin;

// ---- events of the session's handle; `this` is the handle

function emitStream(session, stream, headers, flags, rawHeaders) {
  if (session[kSocket]?.destroyed) { stream.on('error', () => {}); stream.destroy(); return; }
  session.emit('stream', stream, headers, flags, rawHeaders);
}

/** A block of headers: a new stream, or 'response', 'headers', 'push' or 'trailers' of one there is. */
function onSessionHeaders(handle, id, cat, flags, headers, sensitiveHeaders) {
  const session = this[kOwner];
  const refuse = () => { handle.rstStream(NGHTTP2_REFUSED_STREAM); handle.destroy(); };
  if (session.destroyed) { refuse(); return; } // by a listener, in the middle of what was read
  const type = session[kType];
  session[kUpdateTimer]();
  debugStream(id, type, 'headers received');
  const endOfStream = (flags & NGHTTP2_FLAG_END_STREAM) !== 0;
  let stream = session[kState].streams.get(id);
  const obj = toHeaderObject(headers, sensitiveHeaders);
  if (stream === undefined) {
    if (session.closed) { refuse(); return; }
    const server = type === NGHTTP2_SESSION_SERVER;
    stream = server ? new ServerHttp2Stream(session, handle, id, {}, obj) : new ClientHttp2Stream(session, handle, id, {});
    const created = server ? serverCreated : clientCreated, start = server ? serverStart : clientStart;
    if (created.hasSubscribers) created.publish({ stream, headers: obj });
    if (start.hasSubscribers) start.publish({ stream, headers: obj });
    if (endOfStream) stream.push(null);
    if (!server) stream.end();
    else if (obj[':method'] === 'HEAD') { stream.end(); stream[kState].flags |= STREAM_HEAD_REQUEST; } // no body in the answer
    if (endOfStream) stream[kState].endAfterHeaders = true;
    process.nextTick(emitStream, session, stream, obj, flags, headers);
    return;
  }
  const status = obj[':status'];
  let event;
  if (cat === NGHTTP2_HCAT_RESPONSE) event = !endOfStream && status !== undefined && status >= 100 && status < 200 ? 'headers' : 'response';
  else if (cat === NGHTTP2_HCAT_PUSH_RESPONSE) event = 'push';
  else if (status !== undefined && status >= 200) event = 'response';
  else event = endOfStream ? 'trailers' : 'headers';
  if (status === 421) (session[kState].originSet = initOriginSet(session)).delete(stream[kOrigin]);
  debugStream(id, type, "emitting stream '%s' event", event);
  const reqAsync = stream[kRequestAsyncResource];
  if (reqAsync) reqAsync.runInAsyncScope(process.nextTick, null, emit, stream, event, obj, flags, headers);
  else process.nextTick(emit, stream, event, obj, flags, headers);
  if ((event === 'response' || event === 'push') && clientFinish.hasSubscribers) clientFinish.publish({ stream, headers: obj, flags });
  if (endOfStream) { if (reqAsync) reqAsync.runInAsyncScope(() => stream.push(null)); else stream.push(null); }
}

/** Everything is sent of a stream that has trailers to come. */
function onStreamTrailers() {
  const stream = this[kOwner];
  stream[kState].trailersReady = true;
  if (stream.destroyed || stream.closed) return;
  if (!stream.emit('wantTrailers')) stream.sendTrailers({});
}

/** The stream is closed, by RST_STREAM or because both ends are. Returns false when it was not known. */
function onStreamClose(code, peerReset) {
  const stream = this[kOwner];
  if (!stream || stream.destroyed) return false;
  debugStreamObj(stream, 'closed with code %d, closed %s, readable %s', code, stream.closed, stream.readable);
  if (!stream.closed) closeStream(stream, code, kNoRstStream);
  stream[kState].fd = -1;
  stream[kState].flags &= ~STREAM_RST_DEFERRED;
  if (!stream.readable || code !== NGHTTP2_NO_ERROR) stream.destroy();
  else {
    // What was read stays there for the user. Writes are not waited for when the peer reset the stream.
    stream.on('end', peerReset ? stream.destroy : stream[kMaybeDestroy]);
    stream.push(null);
    // Nobody on the server asked for the body: drop it, so that the stream can go.
    if (stream[kSession][kType] === NGHTTP2_SESSION_SERVER && !stream[kState].didRead && stream.readableFlowing === null) stream.resume();
    else stream.read(0);
  }
  return true;
}

function onPing(payload) {
  const session = this[kOwner];
  if (session.destroyed) return;
  session[kUpdateTimer]();
  debugSessionObj(session, 'new ping received');
  session.emit('ping', payload);
}

function onSettings() {
  const session = this[kOwner];
  if (session.destroyed) return;
  session[kUpdateTimer]();
  debugSessionObj(session, 'new settings received');
  session[kRemoteSettings] = undefined;
  session.emit('remoteSettings', session.remoteSettings);
}

/** A frame could not be sent. */
function onFrameError(id, type, code) {
  const session = this[kOwner];
  if (session.destroyed) return;
  debugSessionObj(session, 'error sending frame type %d on stream %d, code: %d', type, id, code);
  const stream = session[kState].streams.get(id), emitter = stream || session;
  emitter[kUpdateTimer]();
  emitter.emit('frameError', type, code, id);
  // A GOAWAY with the reason may be on its way.
  setImmediate(() => { stream?.close(code); session.close(); });
}

function onAltSvc(stream, origin, alt) {
  const session = this[kOwner];
  if (session.destroyed) return;
  debugSessionObj(session, 'altsvc received: stream: %d, origin: %s, alt: %s', stream, origin, alt);
  session[kUpdateTimer]();
  session.emit('altsvc', alt, origin, stream);
}

function initOriginSet(session) {
  let { originSet } = session[kState];
  if (originSet !== undefined) return originSet;
  const socket = session[kSocket];
  session[kState].originSet = originSet = new Set();
  let host = socket.servername;
  if (host === null || host === false) host = socket.remoteFamily === 'IPv6' ? `[${socket.remoteAddress}]` : socket.remoteAddress;
  originSet.add(originOf(`https://${host}${socket.remotePort != null ? `:${socket.remotePort}` : ''}`));
  return originSet;
}
function onOrigin(origins) {
  const session = this[kOwner];
  if (session.destroyed) return;
  debugSessionObj(session, 'origin received: %j', origins);
  session[kUpdateTimer]();
  if (!session.encrypted || session.destroyed) return;
  const originSet = initOriginSet(session);
  for (const origin of origins) {
    if (originSet.size >= session[kMaxOriginSetSize]) { session.destroy(new ERR_HTTP2_TOO_MANY_ORIGINS(session[kMaxOriginSetSize])); return; }
    originSet.add(origin);
  }
  session.emit('origin', origins);
}

/** The peer takes no new streams. Without an error those there are go on, and the session closes after them. */
function onGoawayData(code, lastStreamID, buf) {
  const session = this[kOwner];
  if (session.destroyed) return;
  debugSessionObj(session, 'goaway %d received [last stream id: %d]', code, lastStreamID);
  session[kState].goawayCode = code;
  session[kState].goawayLastStreamID = lastStreamID;
  session.emit('goaway', code, lastStreamID, buf);
  if (code === NGHTTP2_NO_ERROR) session.close();
  else session.destroy(new ERR_HTTP2_SESSION_ERROR(code), NGHTTP2_NO_ERROR); // nothing went wrong on this side
}

function onSessionInternalError(integerCode, customErrorCode) { this[kOwner]?.destroy(new NghttpError(integerCode, customErrorCode)); }

// The handle leaves out events that nobody listens for.
const listenerBits = { __proto__: null, ping: kSessionHasPingListeners, altsvc: kSessionHasAltsvcListeners, remoteSettings: kSessionHasRemoteSettingsListeners };
const listenerCounts = { __proto__: null, priority: kSessionPriorityListenerCount, frameError: kSessionFrameErrorListenerCount };
function sessionListenerAdded(name) {
  if (listenerBits[name] !== undefined) this[kNativeFields][kBitfield] |= 1 << listenerBits[name];
  else if (listenerCounts[name] !== undefined) this[kNativeFields][listenerCounts[name]]++;
}
function sessionListenerRemoved(name) {
  if (listenerBits[name] !== undefined) { if (this.listenerCount(name) === 0) this[kNativeFields][kBitfield] &= ~(1 << listenerBits[name]); } else if (listenerCounts[name] !== undefined) this[kNativeFields][listenerCounts[name]]--;
}
function streamListenerAdded(name) { if (listenerCounts[name] !== undefined && this[kSession]) this[kSession][kNativeFields][listenerCounts[name]]++; }
function streamListenerRemoved(name) { if (listenerCounts[name] !== undefined && this[kSession]) this[kSession][kNativeFields][listenerCounts[name]]--; }

// ---- options

const warnWeight = deprecate(() => {}, 'Priority signaling has been deprecated as of RFC 9113.', 'DEP0194');
const deprecateWeight = (options) => { if ('weight' in options) warnWeight(); };
const setAndValidatePriorityOptions = hideStackFrames((options) => {
  deprecateWeight(options);
  if (options.parent === undefined) options.parent = 0; else validateNumber(options.parent, 'options.parent', 0);
  if (options.exclusive === undefined) options.exclusive = false; else validateBoolean(options.exclusive, 'options.exclusive');
  if (options.silent === undefined) options.silent = false; else validateBoolean(options.silent, 'options.silent');
});

const validateSettings = hideStackFrames((settings) => {
  if (settings === undefined) return;
  assertIsObject(settings.customSettings, 'customSettings', 'Number');
  if (settings.customSettings) {
    const entries = Object.entries(settings.customSettings);
    if (entries.length > MAX_ADDITIONAL_SETTINGS) throw new ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS();
    for (const [key, value] of entries) {
      assertWithinRange('customSettings:id', Number(key), 0, 0xffff);
      assertWithinRange('customSettings:value', Number(value), 0, kMaxInt);
    }
  }
  assertWithinRange('headerTableSize', settings.headerTableSize, 0, kMaxInt);
  assertWithinRange('initialWindowSize', settings.initialWindowSize, 0, kMaxInitialWindowSize);
  assertWithinRange('maxFrameSize', settings.maxFrameSize, 16384, kMaxFrameSize);
  assertWithinRange('maxConcurrentStreams', settings.maxConcurrentStreams, 0, kMaxStreams);
  assertWithinRange('maxHeaderListSize', settings.maxHeaderListSize, 0, kMaxInt);
  assertWithinRange('maxHeaderSize', settings.maxHeaderSize, 0, kMaxInt);
  for (const name of ['enablePush', 'enableConnectProtocol']) if (settings[name] !== undefined && typeof settings[name] !== 'boolean') throw new ERR_HTTP2_INVALID_SETTING_VALUE(name, settings[name]);
});

/** Options of clients and servers alike. */
function validateSessionOptions(options) {
  assertIsArray(options.remoteCustomSettings, 'options.remoteCustomSettings');
  if (options.remoteCustomSettings) {
    options.remoteCustomSettings = [...options.remoteCustomSettings];
    if (options.remoteCustomSettings.length > MAX_ADDITIONAL_SETTINGS) throw new ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS();
  }
  if (options.strictSingleValueFields !== undefined) validateBoolean(options.strictSingleValueFields, 'options.strictSingleValueFields'); else options.strictSingleValueFields = true;
  if (options.connectionWindowSize !== undefined) validateInt32(options.connectionWindowSize, 'options.connectionWindowSize', 1, kMaxInitialWindowSize);
}

function initializeOptions(options) {
  assertIsObject(options, 'options');
  options = { ...options };
  assertIsObject(options.settings, 'options.settings');
  options.settings = { ...options.settings };
  validateSessionOptions(options);
  if (options.maxSessionInvalidFrames !== undefined) validateUint32(options.maxSessionInvalidFrames, 'options.maxSessionInvalidFrames');
  if (options.maxSessionRejectedStreams !== undefined) validateUint32(options.maxSessionRejectedStreams, 'options.maxSessionRejectedStreams');
  if (options.unknownProtocolTimeout !== undefined) validateUint32(options.unknownProtocolTimeout, 'options.unknownProtocolTimeout'); else options.unknownProtocolTimeout = 10000;
  // For HTTP/1 connections with allowHTTP1; the older top-level names (DEP0201) still count.
  options.http1Options = { ...options.http1Options };
  if (options.Http1IncomingMessage !== undefined) options.http1Options.IncomingMessage ??= options.Http1IncomingMessage;
  if (options.Http1ServerResponse !== undefined) options.http1Options.ServerResponse ??= options.Http1ServerResponse;
  options.Http2ServerRequest ||= Http2ServerRequest;
  options.Http2ServerResponse ||= Http2ServerResponse;
  return options;
}
function initializeTLSOptions(options, servername) {
  options = initializeOptions(options);
  if (!options.ALPNCallback) options.ALPNProtocols = options.allowHTTP1 === true ? ['h2', 'http/1.1'] : ['h2'];
  if (servername !== undefined && !options.servername) options.servername = servername;
  return options;
}

// ---- sessions

// What session.socket gives access to: all but what would get between the session and its socket.
const ownProps = new Set(['setTimeout', 'ref', 'unref', 'destroy']);
const forbiddenProps = new Set(['emit', 'end', 'pause', 'read', 'resume', 'write', 'setEncoding', 'setKeepAlive', 'setNoDelay']);
function socketOf(session) {
  const socket = session[kSocket];
  if (socket === undefined) throw new ERR_HTTP2_SOCKET_UNBOUND();
  return socket;
}
const proxySocketHandler = {
  get(session, prop) {
    if (ownProps.has(prop)) return session[prop].bind(session);
    if (forbiddenProps.has(prop)) throw new ERR_HTTP2_NO_SOCKET_MANIPULATION();
    const socket = socketOf(session), value = socket[prop];
    return typeof value === 'function' ? value.bind(socket) : value;
  },
  getPrototypeOf: (session) => Reflect.getPrototypeOf(socketOf(session)),
  set(session, prop, value) {
    if (ownProps.has(prop)) { session[prop] = value; return true; }
    if (forbiddenProps.has(prop)) throw new ERR_HTTP2_NO_SOCKET_MANIPULATION();
    socketOf(session)[prop] = value;
    return true;
  },
};

/** Something to read and write for the session: the socket itself, or one on top of any other Duplex. */
function socketFor(stream) {
  const handle = stream._handle;
  if (handle instanceof StreamHandle || handle?.isStream) return stream;
  const JSStreamSocket = require('internal/js_stream_socket');
  const socket = new JSStreamSocket(stream);
  Object.defineProperty(socket, kBoundSession, { __proto__: null, configurable: true, get: () => stream[kBoundSession], set(session) { stream[kBoundSession] = session; } });
  return socket;
}

function pingCallback(cb) {
  return function pingCallback(ack, duration, payload) { if (ack) cb(null, duration, payload); else cb(new ERR_HTTP2_PING_CANCEL()); };
}
function settingsCallback(cb, ack, duration) {
  this[kState].pendingAck--;
  this[kLocalSettings] = undefined;
  if (ack) {
    debugSessionObj(this, 'settings received');
    const settings = this.localSettings;
    if (typeof cb === 'function') cb(null, settings, duration);
    this.emit('localSettings', settings);
  } else {
    debugSessionObj(this, 'settings canceled');
    if (typeof cb === 'function') cb(new ERR_HTTP2_SETTINGS_CANCEL());
  }
}
function submitSettings(settings, callback) {
  if (this.destroyed) return;
  debugSessionObj(this, 'submitting settings');
  this[kUpdateTimer]();
  updateSettingsBuffer(settings);
  if (!this[kHandle].settings(settingsCallback.bind(this, callback))) this.destroy(new ERR_HTTP2_MAX_PENDING_SETTINGS_ACK());
}
function submitGoaway(code, lastStreamID, opaqueData) {
  if (this.destroyed) return;
  debugSessionObj(this, 'submitting goaway');
  this[kUpdateTimer]();
  this[kHandle].goaway(code, lastStreamID, opaqueData);
}

/** Makes the handle, once the socket is connected. From then on only the session reads and writes the socket. */
function setupHandle(socket, type, options) {
  // Even a session that is gone tells its 'connect' listeners, so that they can clean up.
  if (this.destroyed) { process.nextTick(emit, this, 'connect', this, socket); return; }
  assert(socket._handle !== undefined, 'Internal HTTP/2 Failure. The socket is not connected. Please report this as a bug in Node.js');
  debugSession(type, 'setting up session handle');
  this[kState].flags |= SESSION_READY;
  updateOptionsBuffer(options);
  if (options.remoteCustomSettings) remoteCustomSettingsToBuffer(options.remoteCustomSettings);
  const handle = new binding.Http2Session(type);
  Object.defineProperty(handle, kOwner, { __proto__: null, value: this, writable: true, enumerable: false });
  handle.consume(socket._handle);
  handle.ongracefulclosecomplete = this[kMaybeDestroy].bind(this, null);
  this[kHandle] = handle;
  // Listeners may have been added before the handle was there.
  if (this[kNativeFields]) handle.fields.set(this[kNativeFields].subarray(0, kSessionMaxInvalidFrames));
  this[kNativeFields] = handle.fields;
  this[kEncrypted] = Boolean(socket.encrypted);
  this[kAlpnProtocol] = socket.encrypted ? socket.alpnProtocol : 'h2c';
  const limit = (at, value) => { if (isUint32(value)) new Uint32Array(handle.fields.buffer, at, 1)[0] = value; };
  limit(kSessionMaxInvalidFrames, options.maxSessionInvalidFrames);
  limit(kSessionMaxRejectedStreams, options.maxSessionRejectedStreams);
  this.settings(typeof options.settings === 'object' ? options.settings : {});
  if (type === NGHTTP2_SESSION_SERVER && Array.isArray(options.origins)) Reflect.apply(this.origin, this, options.origins);
  process.nextTick(emit, this, 'connect', this, socket);
}

function emitClose(self, error) {
  if (error) self.emit('error', error);
  self.emit('close');
}
function finishSessionClose(session, error) {
  debugSessionObj(session, 'finishSessionClose');
  const socket = session[kSocket], handle = session[kHandle], server = session[kServer];
  session[kProxySocket] = session[kSocket] = session[kHandle] = undefined;
  if (server) server[kSessions].delete(session);
  session[kNativeFields] = new Uint8Array(kSessionUint8FieldCount);
  if (handle) handle.ondone = null;
  if (socket) socket[kBoundSession] = socket[kServer] = undefined;
  if (!socket || socket.destroyed) { process.nextTick(emitClose, session, error); return; }
  socket.on('close', () => { emitClose(session, error); });
  if (session.closed) socket.resume(); // to notice the other side closing
  socket.end((err) => {
    debugSessionObj(session, 'finishSessionClose socket end', err, error);
    if (!session.closed) setImmediate(() => { socket.destroy(error); });
  });
}
function closeSession(session, code, error) {
  debugSessionObj(session, 'start closing/destroying', error);
  const state = session[kState];
  // The socket may close while the session, destroyed with an error, still waits for its last frames to go out.
  if (session.destroyed) error ??= state.destroyError;
  state.destroyError = error;
  // Before the session counts as destroyed: afterwards the timer would stay.
  session.setTimeout(0);
  session.removeAllListeners('timeout');
  state.flags |= SESSION_DESTROYED;
  state.destroyCode = code;
  const socket = session[kSocket], handle = session[kHandle];
  if (state.pendingStreams.size > 0 || state.streams.size > 0) {
    const cancel = new ERR_HTTP2_STREAM_CANCEL(error);
    state.pendingStreams.forEach((stream) => stream.destroy(cancel));
    state.streams.forEach((stream) => stream.destroy(error));
  }
  if (handle === undefined) { finishSessionClose(session, error); return; }
  handle.ondone = finishSessionClose.bind(null, session, error);
  handle.destroy(code, socket.destroyed);
}

class Http2Session extends EventEmitter {
  constructor(type, options, socket) {
    super();
    if (socket[kBoundSession] !== undefined) throw new ERR_HTTP2_SOCKET_BOUND();
    socket[kBoundSession] = this;
    socket = socketFor(socket);
    socket.on('error', socketOnError);
    socket.on('close', socketOnClose);
    this[kState] = {
      destroyCode: NGHTTP2_NO_ERROR, flags: 0, goawayCode: null, goawayLastStreamID: null, streams: new Map(), pendingStreams: new Set(), pendingAck: 0, shutdownWritableCalled: false,
      writeQueueSize: 0, originSet: undefined,
    };
    this[kEncrypted] = undefined;
    this[kAlpnProtocol] = undefined;
    this[kType] = type;
    this[kProxySocket] = null;
    this[kSocket] = socket;
    this[kTimeout] = null;
    this[kHandle] = undefined;
    this[kStrictSingleValueFields] = options.strictSingleValueFields;
    if (typeof socket.setNoDelay === 'function') socket.setNoDelay();
    if (typeof socket.disableRenegotiation === 'function') socket.disableRenegotiation();
    const setupFn = setupHandle.bind(this, socket, type, options);
    if (socket.connecting || socket.secureConnecting) {
      socket.once(socket.secureConnecting !== undefined ? 'secureConnect' : 'connect', () => { try { setupFn(); } catch (error) { socket.destroy(error); } });
    } else setupFn();
    this[kNativeFields] ||= new Uint8Array(kSessionUint8FieldCount);
    this.on('newListener', sessionListenerAdded);
    this.on('removeListener', sessionListenerRemoved);
    // What the socket has read already, a tick later: a 'remoteSettings' listener may come until then.
    process.nextTick(() => {
      if (!socket.readableLength) return;
      let buf;
      while ((buf = socket.read()) !== null) {
        debugSession(type, `${buf.length} bytes already in buffer`);
        this[kHandle].receive(buf);
      }
    });
    debugSession(type, 'created');
  }
  get encrypted() { return this[kEncrypted]; }
  get alpnProtocol() { return this[kAlpnProtocol]; }
  get originSet() { return !this.encrypted || this.destroyed ? undefined : Array.from(initOriginSet(this)); }
  get connecting() { return (this[kState].flags & SESSION_READY) === 0; }
  get closed() { return (this[kState].flags & SESSION_CLOSED) !== 0; }
  get destroyed() { return (this[kState].flags & SESSION_DESTROYED) !== 0; }
  [kUpdateTimer]() { if (!this.destroyed && this[kTimeout]) this[kTimeout].refresh(); }

  setNextStreamID(id) {
    if (this.destroyed) throw new ERR_HTTP2_INVALID_SESSION();
    validateNumber(id, 'id');
    if (id <= 0 || id > kMaxStreams) throw new ERR_OUT_OF_RANGE('id', `> 0 and <= ${kMaxStreams}`, id);
    this[kHandle].setNextStreamID(id);
  }
  setLocalWindowSize(windowSize) {
    if (this.destroyed) throw new ERR_HTTP2_INVALID_SESSION();
    validateInt32(windowSize, 'windowSize', 0);
    if (this[kHandle].setLocalWindowSize(windowSize) === NGHTTP2_ERR_NOMEM) this.destroy(new ERR_HTTP2_NO_MEM());
  }
  ping(payload, callback) {
    if (this.destroyed) throw new ERR_HTTP2_INVALID_SESSION();
    if (typeof payload === 'function') { callback = payload; payload = undefined; }
    if (payload) {
      validateBuffer(payload, 'payload');
      if (payload.byteLength !== 8) throw new ERR_HTTP2_PING_LENGTH();
    }
    validateFunction(callback, 'callback');
    const cb = pingCallback(callback);
    if (this.connecting || this.closed) { process.nextTick(cb, false, 0.0, payload); return undefined; }
    return this[kHandle].ping(payload, cb);
  }
  [kInspect](depth) {
    if (typeof depth === 'number' && depth < 0) return this;
    const { closed, destroyed, state, localSettings, remoteSettings } = this;
    return `Http2Session ${format({ type: this[kType], closed, destroyed, state, localSettings, remoteSettings })}`;
  }
  get socket() { return this[kProxySocket] === null ? this[kProxySocket] = new Proxy(this, proxySocketHandler) : this[kProxySocket]; }
  get type() { return this[kType]; }
  get goawayCode() { return this[kState].goawayCode || NGHTTP2_NO_ERROR; }
  get goawayLastStreamID() { return this[kState].goawayLastStreamID || 0; }
  get pendingSettingsAck() { return this[kState].pendingAck > 0; }
  get state() { return this.connecting || this.destroyed ? {} : getSessionState(this[kHandle]); }
  get localSettings() {
    if (this[kLocalSettings] !== undefined) return this[kLocalSettings];
    if (this.destroyed || this.connecting) return {};
    return this[kLocalSettings] = getSettings(this[kHandle], false);
  }
  get remoteSettings() {
    const known = 1 << kSessionRemoteSettingsIsUpToDate;
    if ((this[kNativeFields][kBitfield] & known) && this[kRemoteSettings] !== undefined) return this[kRemoteSettings];
    if (this.destroyed || this.connecting) return {};
    this[kNativeFields][kBitfield] |= known;
    return this[kRemoteSettings] = getSettings(this[kHandle], true);
  }
  settings(settings, callback) {
    if (this.destroyed) throw new ERR_HTTP2_INVALID_SESSION();
    assertIsObject(settings, 'settings');
    validateSettings(settings);
    if (callback) validateFunction(callback, 'callback');
    debugSessionObj(this, 'sending settings');
    this[kState].pendingAck++;
    const settingsFn = submitSettings.bind(this, { ...settings }, callback);
    if (this.connecting) this.once('connect', settingsFn); else settingsFn();
  }
  goaway(code = NGHTTP2_NO_ERROR, lastStreamID = 0, opaqueData) {
    if (this.destroyed) throw new ERR_HTTP2_INVALID_SESSION();
    if (opaqueData !== undefined) validateBuffer(opaqueData, 'opaqueData');
    validateNumber(code, 'code');
    validateNumber(lastStreamID, 'lastStreamID');
    const goawayFn = submitGoaway.bind(this, code, lastStreamID, opaqueData);
    if (this.connecting) this.once('connect', goawayFn); else goawayFn();
  }
  /** Ends the session and all its streams now. */
  destroy(error = NGHTTP2_NO_ERROR, code) {
    if (this.destroyed) return;
    debugSessionObj(this, 'destroying');
    if (typeof error === 'number') {
      code = error;
      error = code !== NGHTTP2_NO_ERROR ? new ERR_HTTP2_SESSION_ERROR(code) : undefined;
    }
    if (code === undefined && error != null) code = NGHTTP2_INTERNAL_ERROR;
    closeSession(this, code, error);
  }
  /** Takes no new streams, and ends the session after the last of those there are. */
  close(callback) {
    if (this.closed || this.destroyed) return;
    debugSessionObj(this, 'marking session closed');
    this[kState].flags |= SESSION_CLOSED;
    if (typeof callback === 'function') this.once('close', callback);
    this.goaway();
    this[kHandle]?.setGracefulClose();
    this[kMaybeDestroy]();
  }
  [EventEmitter.captureRejectionSymbol](err, event, ...args) { if (event === 'stream') args[0].destroy(err); else this.destroy(err); }
  [kMaybeDestroy](error) {
    if (error == null) {
      const state = this[kState];
      if (!this.closed || state.streams.size > 0 || state.pendingStreams.size > 0 || this[kHandle]?.hasPendingData()) return;
    }
    this.destroy(error);
  }
  _onTimeout() { callTimeout(this, this); }
  ref() { this[kSocket]?.ref(); }
  unref() { this[kSocket]?.unref(); }
}

class ServerHttp2Session extends Http2Session {
  constructor(options, socket, server) {
    super(NGHTTP2_SESSION_SERVER, options, socket);
    this[kServer] = server;
    if (server) server[kSessions].add(this);
    this[kNativeFields][kSessionPriorityListenerCount] = server ? server.listenerCount('priority') : 0;
  }
  get server() { return this[kServer]; }
  altsvc(alt, originOrStream) {
    if (this.destroyed) throw new ERR_HTTP2_INVALID_SESSION();
    let stream = 0, origin;
    if (typeof originOrStream === 'string') {
      origin = originOf(originOrStream);
      if (origin === 'null') throw new ERR_HTTP2_ALTSVC_INVALID_ORIGIN();
    } else if (typeof originOrStream === 'number') {
      if (originOrStream >>> 0 !== originOrStream || originOrStream === 0) throw new ERR_OUT_OF_RANGE('originOrStream', `> 0 && < ${2 ** 32}`, originOrStream);
      stream = originOrStream;
    } else if (originOrStream !== undefined) {
      if (originOrStream !== null && typeof originOrStream === 'object') origin = originOrStream.origin;
      if (typeof origin !== 'string') throw new ERR_INVALID_ARG_TYPE('originOrStream', ['string', 'number', 'URL', 'object'], originOrStream);
      if (origin === 'null' || origin.length === 0) throw new ERR_HTTP2_ALTSVC_INVALID_ORIGIN();
    }
    validateString(alt, 'alt');
    if (!kQuotedString.test(alt)) throw new ERR_INVALID_CHAR('alt');
    if (alt.length + (origin !== undefined ? origin.length : 0) > kMaxALTSVC) throw new ERR_HTTP2_ALTSVC_LENGTH();
    this[kHandle].altsvc(stream, origin || '', alt);
  }
  origin(...origins) {
    if (this.destroyed) throw new ERR_HTTP2_INVALID_SESSION();
    if (origins.length === 0) return;
    let list = '', length = 0;
    for (let origin of origins) {
      if (typeof origin === 'string') origin = originOf(origin);
      else if (origin != null && typeof origin === 'object') ({ origin } = origin);
      validateString(origin, 'origin');
      if (origin === 'null') throw new ERR_HTTP2_INVALID_ORIGIN();
      list += `${origin}\0`;
      length += origin.length;
    }
    if (length > kMaxALTSVC) throw new ERR_HTTP2_ORIGIN_LENGTH();
    this[kHandle].origin(list, origins.length);
  }
}

/** Submits a request, once the session is connected. */
function requestOnConnect(headersList, options) {
  const session = this[kSession];
  if (session === undefined || session.destroyed) return; // the stream went with it
  if (session.closed) { this.destroy(new ERR_HTTP2_GOAWAY_SESSION()); return; }
  debugSessionObj(session, 'connected, initializing request');
  const streamOptions = (options.endStream ? STREAM_OPTION_EMPTY_PAYLOAD : 0) | (options.waitForTrailers ? STREAM_OPTION_GET_TRAILERS : 0);
  deprecateWeight(options);
  const ret = session[kHandle].request(headersList, streamOptions, options.parent | 0, NGHTTP2_DEFAULT_WEIGHT, !!options.exclusive);
  if (typeof ret === 'number') {
    if (ret === NGHTTP2_ERR_STREAM_ID_NOT_AVAILABLE) this.destroy(new ERR_HTTP2_OUT_OF_STREAMS());
    else if (ret === NGHTTP2_ERR_INVALID_ARGUMENT) this.destroy(new ERR_HTTP2_STREAM_SELF_DEPENDENCY());
    else session.destroy(new NghttpError(ret));
    return;
  }
  this[kInit](ret.id(), ret);
  if (clientStart.hasSubscribers) clientStart.publish({ stream: this, headers: this.sentHeaders });
}

class ClientHttp2Session extends Http2Session {
  constructor(options, socket) {
    super(NGHTTP2_SESSION_CLIENT, options, socket);
    this[kPendingRequestCalls] = null;
  }
  request(headersParam, options) {
    debugSessionObj(this, 'initiating request');
    // The state of the session is an error of the stream; only bad arguments throw.
    let requestError;
    if (this.destroyed) requestError = new ERR_HTTP2_INVALID_SESSION(); else if (this.closed) requestError = new ERR_HTTP2_GOAWAY_SESSION();
    this[kUpdateTimer]();
    let prepared;
    if (Array.isArray(headersParam)) prepared = prepareRequestHeadersArray(headersParam, this);
    else if (headersParam === undefined || (headersParam !== null && typeof headersParam === 'object')) prepared = prepareRequestHeadersObject(headersParam ?? {}, this);
    else throw new ERR_INVALID_ARG_TYPE('headers', ['Object', 'Array'], headersParam);
    const { headersObject, rawHeaders, headersList, scheme, authority, method } = prepared;
    assertIsObject(options, 'options');
    options = { ...options };
    setAndValidatePriorityOptions(options);
    if (options.endStream === undefined) options.endStream = isPayloadMeaningless(method); else validateBoolean(options.endStream, 'options.endStream');

    const stream = new ClientHttp2Stream(this, undefined, undefined, {});
    stream[kSentHeaders] = headersObject;
    stream[kRawHeaders] = rawHeaders;
    stream[kOrigin] = `${scheme}://${authority}`;
    const reqAsync = stream[kRequestAsyncResource] = new AsyncResource('PendingRequest');
    if (options.endStream) stream.end();
    if (options.waitForTrailers) stream[kState].flags |= STREAM_HAS_TRAILERS;
    const { signal } = options;
    if (signal) {
      validateAbortSignal(signal, 'options.signal');
      const aborter = () => { stream.destroy(new AbortError(undefined, { cause: signal.reason })); };
      if (signal.aborted) aborter();
      else { const disposable = EventEmitter.addAbortListener(signal, aborter); stream.once('close', disposable[Symbol.dispose]); }
    }
    if (requestError) process.nextTick(reqAsync.bind(() => { stream.destroy(requestError); }));
    else {
      const onConnect = reqAsync.bind(requestOnConnect.bind(stream, headersList, options));
      if (!this.connecting) onConnect();
      else if (this[kPendingRequestCalls] !== null) this[kPendingRequestCalls].push(onConnect);
      else {
        this[kPendingRequestCalls] = [onConnect];
        this.once('connect', () => { this[kPendingRequestCalls].forEach((f) => f()); this[kPendingRequestCalls] = null; });
      }
    }
    if (clientCreated.hasSubscribers) clientCreated.publish({ stream, headers: stream.sentHeaders });
    return stream;
  }
}

// ---- streams

/** What the handle reads. */
function onHttp2StreamRead(nread, buf) {
  const stream = this[kOwner];
  if (nread > 0) stream[kState].inboundDataUnreported += nread;
  stream[kUpdateTimer]();
  if (nread > 0 && !stream.destroyed) {
    if (!stream.push(buf) && !stream.destroyed) this.readStop();
  } else if (nread < 0) {
    if (nread !== EOF) stream.destroy(new ErrnoException(nread, 'read'));
    else if (stream._readableState.endEmitted) stream[kMaybeDestroy]();
    else {
      // The stream may go when the user has read it all.
      stream.on('end', stream[kMaybeDestroy]);
      stream.push(null);
      stream.read(0);
    }
  }
  stream[kConsumeInbound]();
}

/** Counts bytes that are on their way, so that a timeout can tell whether anything moves. */
function trackWriteState(stream, bytes) {
  const session = stream[kSession];
  stream[kState].writeQueueSize += bytes;
  session[kState].writeQueueSize += bytes;
  session[kHandle].chunksSentSinceLastWrite = 0;
}
function callTimeout(self, session) {
  if (self.destroyed) return;
  if (self[kState].writeQueueSize > 0) {
    const handle = session?.[kHandle], before = handle?.chunksSentSinceLastWrite;
    if (handle !== undefined && before !== handle.updateChunksSent()) { self[kUpdateTimer](); return; }
  }
  self.emit('timeout');
}
function setStreamTimeout(msecs, callback) {
  if (this.destroyed) return this;
  this.timeout = msecs;
  msecs = getTimerDuration(msecs, 'msecs');
  clearTimeout(this[kTimeout]);
  if (msecs === 0) {
    if (callback !== undefined) { validateFunction(callback, 'callback'); this.removeListener('timeout', callback); }
  } else {
    this[kTimeout] = setUnrefTimeout(() => { this._onTimeout(); }, msecs);
    this[kSession]?.[kUpdateTimer]();
    if (callback !== undefined) { validateFunction(callback, 'callback'); this.once('timeout', callback); }
  }
  return this;
}

function streamOnResume() {
  if (this.destroyed) return;
  this[kConsumeInbound]();
  this[kHandle]?.readStart();
}
function streamOnPause() { if (!this.destroyed && !this.pending) this[kHandle]?.readStop(); }

function shutdownWritable(callback) {
  const handle = this[kHandle];
  if (!handle) { callback(); return; }
  const state = this[kState];
  if (state.shutdownWritableCalled) { debugStreamObj(this, 'shutdownWritable() already called'); callback(); return; }
  state.shutdownWritableCalled = true;
  if (handle.shutdown() !== 1) return;
  this.on('finish', () => { this[kMaybeDestroy](); });
  callback();
}

// A write ends in two halves: its data is sent, and the check for the end of the stream, which runs a tick
// after the write so that the last DATA frame can have END_STREAM. One write is under way at a time.
function finishWrite(stream) {
  const state = stream[kState];
  if (--state.writePending !== 0) return;
  const cb = state.writeCb;
  state.writeCb = null;
  const err = aggregateTwoErrors(state.endErr, state.writeErr);
  state.writeErr = state.endErr = null;
  if (err) stream.destroy(err);
  cb(err);
}
function endCheckNT(stream) {
  const state = stream[kState];
  if (state.writeErr || !stream._writableState.ending || stream._writableState.buffered.length || (state.flags & STREAM_HAS_TRAILERS)) { finishWrite(stream); return; }
  debugStreamObj(stream, 'shutting down writable on last write');
  shutdownWritable.call(stream, (err) => { state.endErr = err; finishWrite(stream); });
}
const toBytes = (chunk, encoding) => (typeof chunk !== 'string' || encoding === 'utf8' || encoding === 'utf-8' ? chunk : Buffer.from(chunk, encoding));

function finishSendTrailers(stream, headersList) {
  if (stream.destroyed || stream[kHandle] === undefined) return;
  stream[kState].flags &= ~STREAM_HAS_TRAILERS;
  const ret = stream[kHandle].trailers(headersList);
  if (ret < 0) stream.destroy(new NghttpError(ret)); else stream[kMaybeDestroy]();
}

function closeStream(stream, code, rstStreamStatus = kSubmitRstStream) {
  const type = stream[kSession][kType], state = stream[kState];
  state.flags |= STREAM_CLOSED;
  state.rstCode = code;
  stream.setTimeout(0);
  stream.removeAllListeners('timeout');
  const { ending } = stream._writableState;
  if (rstStreamStatus !== kNoRstStream) {
    if (!ending || stream.writableFinished || code !== NGHTTP2_NO_ERROR || rstStreamStatus === kForceRstStream) finishCloseStream.call(stream, code);
    else { state.flags |= STREAM_RST_DEFERRED; stream.once('finish', finishCloseStream.bind(stream, code)); } // see _destroy()
  }
  if (!ending) {
    if (!stream.aborted) { state.flags |= STREAM_ABORTED; stream.emit('aborted'); }
    stream.end();
  }
  const closed = type === NGHTTP2_SESSION_CLIENT ? clientClose : serverClose;
  if (closed.hasSubscribers) closed.publish({ stream });
}
function finishCloseStream(code) {
  this[kState].flags &= ~STREAM_RST_DEFERRED;
  const submit = () => { this[kHandle]?.rstStream(code); };
  if (this.pending) { this.push(null); this.once('ready', submit); return; } // it has no number yet
  submit();
}

class Http2Stream extends Duplex {
  constructor(session, options) {
    options.allowHalfOpen = true;
    options.decodeStrings = false;
    options.autoDestroy = false;
    super(options);
    this.cork(); // until there is a handle
    this[kSession] = session;
    session[kState].pendingStreams.add(this);
    this._readableState.readingMore = true; // to see in _read() whether anyone read
    this[kTimeout] = null;
    this[kState] = {
      didRead: false, inboundDataUnreported: 0, flags: 0, rstCode: NGHTTP2_NO_ERROR, writeQueueSize: 0, trailersReady: false, endAfterHeaders: false, writeCb: null, writeErr: null, endErr: null,
      writePending: 0, shutdownWritableCalled: false, fd: -1,
    };
    this[kRequest] = null;
    this[kProxySocket] = null;
    this.on('pause', streamOnPause);
    this.on('newListener', streamListenerAdded);
    this.on('removeListener', streamListenerRemoved);
  }
  [kUpdateTimer]() {
    if (this.destroyed) return;
    if (this[kTimeout]) this[kTimeout].refresh();
    this[kSession]?.[kUpdateTimer]();
  }
  [kInit](id, handle) {
    this[kState].flags |= STREAM_READY;
    const state = this[kSession][kState];
    state.pendingStreams.delete(this);
    state.streams.set(id, this);
    this[kID] = id;
    handle[kOwner] = this;
    this[kHandle] = handle;
    handle.onread = onHttp2StreamRead;
    this.uncork();
    this.emit('ready');
  }
  [kInspect](depth) {
    if (typeof depth === 'number' && depth < 0) return this;
    const { closed, destroyed, state, _readableState: readableState, _writableState: writableState } = this;
    return `Http2Stream ${format({ id: this[kID] || '<pending>', closed, destroyed, state, readableState, writableState })}`;
  }
  get bufferSize() { return this[kState].writeQueueSize + this.writableLength; }
  get endAfterHeaders() { return this[kState].endAfterHeaders; }
  get sentHeaders() {
    const raw = this[kRawHeaders];
    if (this[kSentHeaders] || !raw) return this[kSentHeaders];
    const headers = { __proto__: null };
    for (let i = 0; i < raw.length; i += 2) {
      const key = raw[i], value = raw[i + 1], existing = headers[key];
      if (existing === undefined) headers[key] = value;
      else if (Array.isArray(existing)) existing.push(value);
      else headers[key] = [existing, value];
    }
    if (raw[kSensitiveHeaders] !== undefined) headers[kSensitiveHeaders] = raw[kSensitiveHeaders];
    return this[kSentHeaders] = headers;
  }
  get sentTrailers() { return this[kSentTrailers]; }
  get sentInfoHeaders() { return this[kInfoHeaders]; }
  get pending() { return this[kID] === undefined; }
  get id() { return this[kID]; }
  get session() { return this[kSession]; }
  _onTimeout() { callTimeout(this, this[kSession]); }
  get headersSent() { return (this[kState].flags & STREAM_HEADERS_SENT) !== 0; }
  get aborted() { return (this[kState].flags & STREAM_ABORTED) !== 0; }
  get headRequest() { return (this[kState].flags & STREAM_HEAD_REQUEST) !== 0; }
  get rstCode() { return this[kState].rstCode; }
  get state() { return this.destroyed || this[kID] === undefined || this[kHandle] === undefined ? {} : getStreamState(this[kHandle]); }
  [kProceed]() { assert.fail('Implementers MUST implement this. Please report this as a bug in Node.js'); }
  [kAfterAsyncWrite]({ bytes }) {
    this[kState].writeQueueSize -= bytes;
    if (this.session !== undefined) this.session[kState].writeQueueSize -= bytes;
  }
  [kWriteGeneric](writev, data, encoding, cb) {
    if (this.pending) { this.once('ready', this[kWriteGeneric].bind(this, writev, data, encoding, cb)); return; } // someone uncorked it
    if (this.destroyed) return;
    if (this[kHandle] === undefined) { cb(new ERR_HTTP2_INVALID_STREAM()); return; }
    this[kUpdateTimer]();
    if (!this.headersSent) this[kProceed]();
    const state = this[kState];
    state.writeCb = cb;
    state.writeErr = state.endErr = null;
    if (state.flags & STREAM_HAS_TRAILERS) state.writePending = 1;
    else { state.writePending = 2; process.nextTick(endCheckNT, this); }
    const written = (err) => { state.writeErr = err; finishWrite(this); };
    const chunks = writev ? data.map((entry) => toBytes(entry.chunk, entry.encoding)) : [toBytes(data, encoding)];
    const bytes = this[kHandle].write(chunks, (status) => {
      if (this.destroyed) { written(null); return; }
      if (status < 0) { written(new ErrnoException(status, 'write')); return; }
      this[kUpdateTimer]();
      this[kAfterAsyncWrite]({ bytes });
      written(null);
    });
    if (bytes < 0) written(new ErrnoException(bytes, 'write'));
    if (this[kSession] === undefined) return;
    trackWriteState(this, Math.max(0, bytes));
    if (this.session[kType] === NGHTTP2_SESSION_CLIENT && clientBodyChunk.hasSubscribers) {
      if (writev && data.allBuffers) data = data.map((entry) => entry.chunk);
      clientBodyChunk.publish({ stream: this, writev, data, encoding });
    }
  }
  _write(data, encoding, cb) { this[kWriteGeneric](false, data, encoding, cb); }
  _writev(data, cb) { this[kWriteGeneric](true, data, '', cb); }
  _final(cb) {
    if (this.pending) { this.once('ready', () => this._final(cb)); return; }
    debugStreamObj(this, 'shutting down writable on _final');
    shutdownWritable.call(this, cb);
    if (this.session?.[kType] === NGHTTP2_SESSION_CLIENT && clientBodySent.hasSubscribers) clientBodySent.publish({ stream: this });
  }
  _read() {
    if (this.destroyed) { this.push(null); return; }
    if (!this[kState].didRead) { this._readableState.readingMore = false; this[kState].didRead = true; }
    if (this.pending) this.once('ready', streamOnResume); else streamOnResume.call(this);
  }
  read(n) {
    const chunk = super.read(n);
    if (chunk !== null) this[kConsumeInbound]();
    return chunk;
  }
  /** Tells the session how much of the data the user has taken, so that other data may have the memory. */
  [kConsumeInbound]() {
    if (this.destroyed) return;
    const state = this[kState], request = this[kRequest];
    if (state.inboundDataUnreported === 0) return;
    let remaining = getQueuedDataSize(this);
    if (request !== null && request !== undefined && !request.destroyed) remaining += getQueuedDataSize(request);
    if (remaining >= state.inboundDataUnreported) return;
    this[kHandle]?.consumeInbound(remaining);
    state.inboundDataUnreported = remaining;
  }
  sendTrailers(headers) {
    if (this.destroyed || this.closed) throw new ERR_HTTP2_INVALID_STREAM();
    if (this[kSentTrailers]) throw new ERR_HTTP2_TRAILERS_ALREADY_SENT();
    if (!this[kState].trailersReady) throw new ERR_HTTP2_TRAILERS_NOT_READY();
    assertIsObject(headers, 'headers');
    headers = Object.assign({ __proto__: null }, headers);
    debugStreamObj(this, 'sending trailers');
    this[kUpdateTimer]();
    const headersList = buildNgHeaderString(headers, assertValidPseudoHeaderTrailer, this.session[kStrictSingleValueFields]);
    this[kSentTrailers] = headers;
    setImmediate(finishSendTrailers, this, headersList);
  }
  get closed() { return (this[kState].flags & STREAM_CLOSED) !== 0; }
  /** Ends the stream with an RST_STREAM. */
  close(code = NGHTTP2_NO_ERROR, callback) {
    validateInteger(code, 'code', 0, kMaxInt);
    if (callback !== undefined) validateFunction(callback, 'callback');
    if (this.closed) return;
    if (callback !== undefined) this.once('close', callback);
    closeStream(this, code);
  }
  _destroy(err, callback) {
    const session = this[kSession], handle = this[kHandle], id = this[kID], state = this[kState], sessionState = session[kState];
    debugStream(id || 'pending', session[kType], 'destroying stream');
    const sessionCode = sessionState.goawayCode || sessionState.destroyCode;
    // A stream that closed well has no error, whatever became of the session since.
    let code = this.closed ? this.rstCode : sessionCode;
    if (err != null) code = sessionCode || (err instanceof AbortError ? NGHTTP2_CANCEL : NGHTTP2_INTERNAL_ERROR);
    const hasHandle = handle !== undefined;
    if (!this.closed) closeStream(this, code, hasHandle ? kForceRstStream : kNoRstStream);
    else if (state.flags & STREAM_RST_DEFERRED) {
      // The 'finish' that close() left the RST_STREAM to will not come.
      state.flags &= ~STREAM_RST_DEFERRED;
      if (hasHandle) handle.rstStream(code);
    }
    if (!this._readableState.ended) this[kIncomplete] = true;
    this.push(null);
    if (hasHandle) { handle.destroy(); sessionState.streams.delete(id); } else sessionState.pendingStreams.delete(this);
    sessionState.writeQueueSize -= state.writeQueueSize;
    state.writeQueueSize = 0;
    // CANCEL is how a user aborts: the 'aborted' event tells of it.
    if (err == null && code !== NGHTTP2_NO_ERROR && code !== NGHTTP2_CANCEL) err = new ERR_HTTP2_STREAM_ERROR(nameForErrorCode[code] || code);
    this[kSession] = undefined;
    this[kHandle] = undefined;
    setImmediate(() => { session[kMaybeDestroy](); }); // it may have waited for this stream
    if (err) {
      const failed = session[kType] === NGHTTP2_SESSION_CLIENT ? clientError : serverError;
      if (failed.hasSubscribers) failed.publish({ stream: this, error: err });
    }
    if (state.writeCb !== null) {
      const { writeCb } = state;
      state.writeCb = null;
      state.writePending = 0;
      writeCb(err);
    }
    callback(err);
  }
  /** Destroys the stream if both sides are done. */
  [kMaybeDestroy](code = NGHTTP2_NO_ERROR) {
    if (code !== NGHTTP2_NO_ERROR) { this.destroy(); return; }
    if (!this.writableFinished) return;
    if (!this.readable && this.closed) { this.destroy(); return; }
    // The server has answered and nobody looks at the body, which may still be coming: stop it.
    const state = this[kState];
    if (this.headersSent && this[kSession]?.[kType] === NGHTTP2_SESSION_SERVER && !(state.flags & STREAM_HAS_TRAILERS) && !state.didRead && this.readableFlowing === null && !this.endAfterHeaders) {
      setImmediate(callStreamClose, this); // pushed streams go first
    }
  }
}
function callStreamClose(stream) { stream.close(); }
Http2Stream.prototype.priority = deprecate(function priority(options) {
  if (this.destroyed) throw new ERR_HTTP2_INVALID_STREAM();
}, 'http2Stream.priority is longer supported after priority signalling was deprecated in RFC 9113', 'DEP0194');

// ---- responses

const forbidsPayload = (status) => status === 204 || status === 205 || status === 304;

function validatePreparedResponseHeaders(headers, statusCode) {
  if (statusCode < 200 || statusCode > 599) throw new ERR_HTTP2_STATUS_INVALID(statusCode);
  const neverIndex = headers[kSensitiveHeaders];
  if (neverIndex !== undefined && !Array.isArray(neverIndex)) throw new ERR_INVALID_ARG_VALUE('headers[http2.neverIndex]', neverIndex);
}
function prepareResponseHeadersObject(given, options) {
  assertIsObject(given, 'headers', ['Object', 'Array']);
  const headers = { __proto__: null };
  if (given !== undefined) {
    for (const key in given) if (Object.hasOwn(given, key)) headers[key] = given[key];
    headers[kSensitiveHeaders] = given[kSensitiveHeaders];
  }
  const statusCode = headers[':status'] = headers[':status'] | 0 || 200;
  if (headers.date == null && (options.sendDate == null || options.sendDate)) headers.date = utcDate();
  validatePreparedResponseHeaders(headers, statusCode);
  return { headers, statusCode };
}
function prepareResponseHeadersArray(headers, options) {
  let statusCode, dated = false;
  for (let i = 0; i < headers.length; i += 2) {
    const name = headers[i].toLowerCase();
    if (name === ':status') statusCode = headers[i + 1] | 0; else if (name === 'date') dated = true;
  }
  if (!statusCode) headers.unshift(':status', statusCode = 200);
  if (!dated && (options.sendDate == null || options.sendDate)) headers.push('date', utcDate());
  validatePreparedResponseHeaders(headers, statusCode);
  return { headers, statusCode };
}
function prepareResponseHeaders(stream, headersParam, options) {
  const raw = Array.isArray(headersParam);
  const { headers, statusCode } = raw ? prepareResponseHeadersArray(headersParam, options) : prepareResponseHeadersObject(headersParam, options);
  stream[raw ? kRawHeaders : kSentHeaders] = headers;
  return { headers, headersList: buildNgHeaderString(headers, assertValidPseudoHeaderResponse, stream.session[kStrictSingleValueFields]), statusCode };
}

// Closing a descriptor of ours does not fail.
function tryClose(fd) { fs.close(fd, assert.ifError); }

/** Sends what a descriptor has, from `offset` or its own position (-1), `length` bytes or to the end (-1). */
class FilePipe {
  constructor(stream, fd, offset, length) {
    this.stream = stream;
    this.handle = stream[kHandle];
    this.fd = fd;
    this.position = offset;
    this.left = length;
    this.wrap = new AsyncWrap('FILEHANDLE', this);
    /** Of the first read; hooks see the later ones as wrappers of it. */
    this.request = null;
    this.wrap.run(() => this.read());
  }
  read() {
    if (this.handle.dead) { this.end(); return; }
    const size = this.left < 0 ? 65536 : Math.min(this.left, 65536);
    if (size === 0) { this.finish(); return; }
    const buffer = Buffer.allocUnsafeSlow(size);
    const complete = loop.startRequest('FSREQCALLBACK', this.request === null ? this.request = {} : { handle: this.request });
    const position = this.position < 0 ? -1 : this.position;
    const go = () => complete(() => {
      const n = sys.read(this.fd, buffer, 0, size, position);
      if (n < 0) {
        if (!this.handle.dead) { this.stream.close(NGHTTP2_INTERNAL_ERROR); this.finish(); } else this.end();
        return;
      }
      if (n === 0) { this.finish(); return; }
      if (this.position >= 0) this.position += n;
      if (this.left > 0) this.left -= n;
      const done = (status) => { if (status < 0) this.end(); else this.read(); };
      if (this.handle.dead || this.handle.write([buffer.subarray(0, n)], done) < 0) this.end();
    });
    if (position === -1) loop.whenReadable(this.fd, go); else go();
  }
  finish() { if (!this.handle.dead) this.handle.shutdown(); this.end(); }
  end() { this.wrap.destroy(); if (this.stream.ownsFd) fs.close(this.fd, (err) => { if (err) this.stream.destroy(err); }); }
}

function processRespondWithFD(self, fd, headers, offset = 0, length = -1, streamOptions = 0) {
  self[kState].flags |= STREAM_HEADERS_SENT;
  const fail = (err) => { if (self.ownsFd) tryClose(fd); self.destroy(err); };
  let headersList;
  try { headersList = buildNgHeaderString(headers, assertValidPseudoHeaderResponse, self.session[kStrictSingleValueFields]); } catch (err) { fail(err); return; }
  self[kSentHeaders] = headers;
  // Ended as far as the user is concerned; the handle is not.
  self._final = null;
  self.end();
  const ret = self[kHandle].respond(headersList, streamOptions);
  if (ret < 0) { fail(new NghttpError(ret)); return; }
  defaultTriggerAsyncIdScope(self[kHandle].getAsyncId(), () => new FilePipe(self, fd, offset, length));
  trackWriteState(self, 1); // there is something to write, however much
}

function doSendFD(session, options, fd, headers, streamOptions, err, stat) {
  if (err) { this.destroy(err); return; }
  if (this.destroyed || this.closed) { this.destroy(new ERR_HTTP2_INVALID_STREAM()); return; }
  const statOptions = { offset: options.offset !== undefined ? options.offset : 0, length: options.length !== undefined ? options.length : -1 };
  // statCheck() may cancel the response, or send another one.
  if ((typeof options.statCheck === 'function' && options.statCheck.call(this, stat, headers, statOptions) === false) || this.headersSent) return;
  processRespondWithFD(this, fd, headers, statOptions.offset | 0, statOptions.length | 0, streamOptions);
}
function doSendFileFD(session, options, fd, headers, streamOptions, err, stat) {
  const fail = (err) => { tryClose(fd); if (options.onError) options.onError(err); else this.destroy(err); };
  if (err) { fail(err); return; }
  if (!stat.isFile()) {
    const isDirectory = stat.isDirectory();
    if (options.offset !== undefined || options.length !== undefined || isDirectory) { fail(isDirectory ? new ERR_HTTP2_SEND_FILE() : new ERR_HTTP2_SEND_FILE_NOSEEK()); return; }
    options.offset = options.length = -1;
  }
  if (this.destroyed || this.closed) { tryClose(fd); this.destroy(new ERR_HTTP2_INVALID_STREAM()); return; }
  const statOptions = { offset: options.offset !== undefined ? options.offset : 0, length: options.length !== undefined ? options.length : -1 };
  if ((typeof options.statCheck === 'function' && options.statCheck.call(this, stat, headers) === false) || this.headersSent) { tryClose(fd); return; }
  if (stat.isFile()) {
    const rest = stat.size - +statOptions.offset;
    headers['content-length'] = statOptions.length = statOptions.length < 0 ? rest : Math.min(rest, statOptions.length);
  }
  processRespondWithFD(this, fd, headers, options.offset | 0, statOptions.length | 0, streamOptions);
}
function afterOpen(session, options, headers, streamOptions, err, fd) {
  if (err) { if (options.onError) options.onError(err); else this.destroy(err); return; }
  if (this.destroyed || this.closed) { tryClose(fd); return; }
  this[kState].fd = fd;
  fs.fstat(fd, doSendFileFD.bind(this, session, options, fd, headers, streamOptions));
}

class ServerHttp2Stream extends Http2Stream {
  constructor(session, handle, id, options, headers) {
    super(session, options);
    this[kInit](id, handle);
    this[kProtocol] = headers[':scheme'];
    this[kAuthority] = getAuthority(headers);
  }
  get pushAllowed() { return !this.destroyed && !this.closed && !this.session.closed && !this.session.destroyed && this[kSession].remoteSettings.enablePush; }
  pushStream(headers, options, callback) {
    if (!this.pushAllowed) throw new ERR_HTTP2_PUSH_DISABLED();
    if (this[kID] % 2 === 0) throw new ERR_HTTP2_NESTED_PUSH();
    const session = this[kSession];
    debugStreamObj(this, 'initiating push stream');
    this[kUpdateTimer]();
    if (typeof options === 'function') { callback = options; options = undefined; }
    validateFunction(callback, 'callback');
    assertIsObject(options, 'options');
    options = { ...options };
    options.endStream = !!options.endStream;
    assertIsObject(headers, 'headers');
    headers = Object.assign({ __proto__: null }, headers);
    if (headers[':method'] === undefined) headers[':method'] = 'GET';
    if (getAuthority(headers) === undefined) headers[':authority'] = this[kAuthority];
    if (headers[':scheme'] === undefined) headers[':scheme'] = this[kProtocol];
    if (headers[':path'] === undefined) headers[':path'] = '/';
    const headRequest = headers[':method'] === 'HEAD';
    if (headRequest) options.endStream = true;
    const headersList = buildNgHeaderString(headers, assertValidPseudoHeader, this.session[kStrictSingleValueFields]);
    const ret = this[kHandle].pushPromise(headersList, options.endStream ? STREAM_OPTION_EMPTY_PAYLOAD : 0);
    if (typeof ret === 'number') {
      const err = ret === NGHTTP2_ERR_STREAM_ID_NOT_AVAILABLE ? new ERR_HTTP2_OUT_OF_STREAMS() : ret === NGHTTP2_ERR_STREAM_CLOSED ? new ERR_HTTP2_INVALID_STREAM() : new NghttpError(ret);
      process.nextTick(callback, err);
      return;
    }
    const stream = new ServerHttp2Stream(session, ret, ret.id(), options, headers);
    stream[kSentHeaders] = headers;
    stream.push(null);
    if (options.endStream) stream.end();
    if (headRequest) stream[kState].flags |= STREAM_HEAD_REQUEST;
    process.nextTick(() => {
      if (serverStart.hasSubscribers) serverStart.publish({ stream, headers });
      callback(null, stream, headers, 0);
    });
    if (serverCreated.hasSubscribers) serverCreated.publish({ stream, headers });
  }
  #checkRespond() {
    if (this.destroyed || this.closed) throw new ERR_HTTP2_INVALID_STREAM();
    if (this.headersSent) throw new ERR_HTTP2_HEADERS_SENT();
  }
  respond(headersParam, options) {
    this.#checkRespond();
    const state = this[kState];
    assertIsObject(options, 'options');
    options ??= kEmptyObject;
    debugStreamObj(this, 'initiating response');
    this[kUpdateTimer]();
    const endStream = !!options.endStream;
    let streamOptions = endStream ? STREAM_OPTION_EMPTY_PAYLOAD : 0;
    if (options.waitForTrailers) { streamOptions |= STREAM_OPTION_GET_TRAILERS; state.flags |= STREAM_HAS_TRAILERS; }
    const { headers, headersList, statusCode } = prepareResponseHeaders(this, headersParam, options);
    state.flags |= STREAM_HEADERS_SENT;
    if (endStream || forbidsPayload(statusCode) || this.headRequest) this.end();
    const ret = this[kHandle].respond(headersList, streamOptions);
    if (ret < 0) this.destroy(new NghttpError(ret));
    else if (serverFinish.hasSubscribers) serverFinish.publish({ stream: this, headers, flags: state.flags });
  }
  /** The checks that respondWithFD() and respondWithFile() have in common. */
  #fileOptions(options) {
    assertIsObject(options, 'options');
    options = { ...options };
    if (options.offset !== undefined && typeof options.offset !== 'number') throw new ERR_INVALID_ARG_VALUE('options.offset', options.offset);
    if (options.length !== undefined && typeof options.length !== 'number') throw new ERR_INVALID_ARG_VALUE('options.length', options.length);
    if (options.statCheck !== undefined && typeof options.statCheck !== 'function') throw new ERR_INVALID_ARG_VALUE('options.statCheck', options.statCheck);
    if (options.waitForTrailers) this[kState].flags |= STREAM_HAS_TRAILERS;
    return options;
  }
  #fileHeaders(headersParam, options) {
    const { headers, statusCode } = prepareResponseHeadersObject(headersParam, options);
    if (forbidsPayload(statusCode) || this.headRequest) throw new ERR_HTTP2_PAYLOAD_FORBIDDEN(statusCode);
    return headers;
  }
  respondWithFD(fd, headersParam, options) {
    this.#checkRespond();
    const session = this[kSession];
    options = this.#fileOptions(options);
    const streamOptions = options.waitForTrailers ? STREAM_OPTION_GET_TRAILERS : 0;
    if (fd instanceof FileHandle) ({ fd } = fd); else if (typeof fd !== 'number') throw new ERR_INVALID_ARG_TYPE('fd', ['number', 'FileHandle'], fd);
    debugStreamObj(this, 'initiating response from fd');
    this[kUpdateTimer]();
    this.ownsFd = false;
    const headers = this.#fileHeaders(headersParam, options);
    if (options.statCheck !== undefined) { fs.fstat(fd, doSendFD.bind(this, session, options, fd, headers, streamOptions)); return; }
    processRespondWithFD(this, fd, headers, options.offset, options.length, streamOptions);
  }
  respondWithFile(path, headersParam, options) {
    this.#checkRespond();
    const session = this[kSession];
    options = this.#fileOptions(options);
    debugStreamObj(this, 'initiating response from file');
    this[kUpdateTimer]();
    this.ownsFd = true;
    const headers = this.#fileHeaders(headersParam, options);
    fs.open(path, 'r', afterOpen.bind(this, session, options, headers, options.waitForTrailers ? STREAM_OPTION_GET_TRAILERS : 0));
  }
  additionalHeaders(headers) {
    if (this.destroyed || this.closed) throw new ERR_HTTP2_INVALID_STREAM();
    if (this.headersSent) throw new ERR_HTTP2_HEADERS_AFTER_RESPOND();
    assertIsObject(headers, 'headers');
    headers = Object.assign({ __proto__: null }, headers);
    debugStreamObj(this, 'sending additional headers');
    if (headers[':status'] != null) {
      const statusCode = headers[':status'] |= 0;
      if (statusCode === 101) throw new ERR_HTTP2_STATUS_101();
      if (statusCode < 100 || statusCode >= 200) throw new ERR_HTTP2_INVALID_INFO_STATUS(statusCode);
    }
    this[kUpdateTimer]();
    const headersList = buildNgHeaderString(headers, assertValidPseudoHeaderResponse, this.session[kStrictSingleValueFields]);
    if (this[kInfoHeaders]) this[kInfoHeaders].push(headers); else this[kInfoHeaders] = [headers];
    const ret = this[kHandle].info(headersList);
    if (ret < 0) this.destroy(new NghttpError(ret));
  }
}
ServerHttp2Stream.prototype[kProceed] = ServerHttp2Stream.prototype.respond;

class ClientHttp2Stream extends Http2Stream {
  constructor(session, handle, id, options) {
    super(session, options);
    this[kState].flags |= STREAM_HEADERS_SENT;
    if (id !== undefined) this[kInit](id, handle);
    this.on('headers', handleHeaderContinue);
  }
}
function handleHeaderContinue(headers) { if (headers[':status'] === 100) this.emit('continue'); }

for (const C of [Http2Stream, Http2Session]) Object.defineProperty(C.prototype, 'setTimeout', { __proto__: null, configurable: true, enumerable: true, writable: true, value: setStreamTimeout });

// ---- sockets

function socketOnError(error) {
  const session = this[kBoundSession];
  if (session === undefined) return;
  // After its GOAWAY the other side may drop the connection.
  if (error.code === 'ECONNRESET' && session[kState].goawayCode !== null) { session.destroy(); return; }
  debugSessionObj(session, 'socket error [%s]', error.message);
  session.destroy(error);
}
function socketOnClose() {
  const session = this[kBoundSession];
  if (session === undefined) return;
  debugSessionObj(session, 'socket closed');
  const err = session.connecting ? new ERR_SOCKET_CLOSED() : null;
  const state = session[kState], handle = session[kHandle];
  const cancel = (stream) => stream.close(NGHTTP2_CANCEL);
  state.pendingStreams.forEach(cancel);
  const detached = [];
  // With all frames exchanged, streams that have all their data stay readable without the session.
  const drained = err === null && session.closed && state.streams.size > 0 && handle !== undefined && !handle.hasPendingData();
  state.streams.forEach((stream) => { if (drained && stream.closed && stream._readableState.ended) detached.push(stream); else cancel(stream); });
  for (const stream of detached) state.streams.delete(stream[kID]);
  session.close();
  closeSession(session, NGHTTP2_NO_ERROR, err);
  for (const stream of detached) {
    const own = stream[kHandle];
    stream[kHandle] = undefined;
    own?.destroy();
  }
}

// ---- servers

function sessionOnStream(stream, headers, flags, rawHeaders) { this[kServer]?.emit('stream', stream, headers, flags, rawHeaders); }
function sessionOnPriority(stream, parent, weight, exclusive) { this[kServer]?.emit('priority', stream, parent, weight, exclusive); }
function sessionOnError(error) { this[kServer]?.emit('sessionError', error, this); }
function sessionOnTimeout() { if (!this.destroyed && !this.closed && !this[kServer].emit('timeout', this)) this.destroy(); }

function connectionListener(socket) {
  debug('Http2Session server: received a connection');
  const options = this[kOptions] || {};
  if (socket.alpnProtocol === false || socket.alpnProtocol === 'http/1.1') {
    if (options.allowHTTP1 === true) { httpConnectionListener.call(this, socket); return; }
    debug('Unknown protocol from %s:%s', socket.remoteAddress, socket.remotePort);
    if (this.emit('unknownProtocol', socket)) return;
    debug('Unknown protocol timeout:  %s', options.unknownProtocolTimeout);
    const timer = setTimeout(() => {
      if (socket.destroyed) return;
      debug('UnknownProtocol socket timeout, destroy socket');
      socket.destroy();
    }, options.unknownProtocolTimeout);
    timer.unref();
    socket.once('close', () => clearTimeout(timer));
    // It may be HTTP/1 that the other side speaks.
    socket.end('HTTP/1.0 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nMissing ALPN Protocol, expected `h2` to be available.\n' +
               'If this is a HTTP request: The server was not configured with the `allowHTTP1` option or a listener for the `unknownProtocol` event.\n');
    return;
  }
  const session = new ServerHttp2Session(options, socket, this);
  session.on('stream', sessionOnStream);
  session.on('error', sessionOnError);
  session.on('priority', sessionOnPriority);
  session[kNativeFields][kSessionPriorityListenerCount]--; // that one does not count
  if (this.timeout) session.setTimeout(this.timeout, sessionOnTimeout);
  socket[kServer] = this;
  this.emit('session', session);
}

function setupCompat(ev) {
  if (ev !== 'request') return;
  this.removeListener('newListener', setupCompat);
  this.on('stream', onServerStream.bind(this, this[kOptions].Http2ServerRequest, this[kOptions].Http2ServerResponse));
}
function closeAllSessions(server) { for (const session of server[kSessions]) session.close(); }

const serverMethods = {
  setTimeout(msecs, callback) {
    this.timeout = msecs;
    if (callback !== undefined) { validateFunction(callback, 'callback'); this.on('timeout', callback); }
    return this;
  },
  updateSettings(settings) {
    assertIsObject(settings, 'settings');
    validateSettings(settings);
    this[kOptions].settings = { ...this[kOptions].settings, ...settings };
  },
};
function initServer(server, options) {
  server[kOptions] = options;
  server[kSessions] = new Set();
  server.timeout = 0;
  server.on('newListener', setupCompat);
}

class Http2Server extends net.Server {
  constructor(options, requestListener) {
    options = initializeOptions(options);
    super(options, connectionListener);
    initServer(this, options);
    if (typeof requestListener === 'function') this.on('request', requestListener);
  }
  close() {
    Reflect.apply(net.Server.prototype.close, this, arguments);
    closeAllSessions(this);
  }
  async [Symbol.asyncDispose]() { await promisify(super.close).call(this); }
}
Http2Server.prototype[EventEmitter.captureRejectionSymbol] = function(err, event, ...args) {
  if (event === 'stream') {
    const [stream] = args;
    if (stream.sentHeaders) stream.destroy(err); else { stream.respond({ ':status': 500 }); stream.end(); }
  } else if (event === 'request') {
    const [, res] = args;
    if (res.headersSent || res.finished) { res.destroy(); return; }
    for (const name of res.getHeaderNames()) res.removeHeader(name); // they may say too much
    res.statusCode = 500;
    res.end(STATUS_CODES[500]);
  } else Reflect.apply(net.Server.prototype[EventEmitter.captureRejectionSymbol], this, [err, event, ...args]);
};

function onErrorSecureServerSession(err, socket) { if (!this.emit('clientError', err, socket)) socket.destroy(err); }

const addMethods = (C) => { for (const [name, value] of Object.entries(serverMethods)) Object.defineProperty(C.prototype, name, { __proto__: null, value, writable: true, enumerable: false, configurable: true }); };
addMethods(Http2Server);

let Http2SecureServer;
/** The class is made when it is needed, so that http2 works without TLS. */
function secureServerClass() {
  if (Http2SecureServer !== undefined) return Http2SecureServer;
  const { Server: TLSServer } = require('tls');
  Http2SecureServer = class Http2SecureServer extends TLSServer {
    constructor(options, requestListener) {
      options = initializeTLSOptions(options);
      super(options, connectionListener);
      initServer(this, options);
      if (options.allowHTTP1 === true) {
        storeHTTPOptions.call(this, { ...options, ...options.http1Options });
        this.shouldUpgradeCallback = function() { return this.listenerCount('upgrade') > 0; };
        this.on('listening', setupConnectionsTracking);
      }
      if (typeof requestListener === 'function') this.on('request', requestListener);
      this.on('tlsClientError', onErrorSecureServerSession);
    }
    close() {
      Reflect.apply(TLSServer.prototype.close, this, arguments);
      if (this[kOptions].allowHTTP1 === true) httpServerPreClose(this);
      closeAllSessions(this);
    }
    closeIdleConnections() { if (this[kOptions].allowHTTP1 === true) Reflect.apply(HttpServer.prototype.closeIdleConnections, this, arguments); }
  };
  addMethods(Http2SecureServer);
  return Http2SecureServer;
}

function connect(authority, options, listener) {
  if (typeof options === 'function') { listener = options; options = undefined; }
  assertIsObject(options, 'options');
  options = { ...options };
  let { maxOriginSetSize } = options;
  if (maxOriginSetSize != null) validateNumber(maxOriginSetSize, 'options.maxOriginSetSize', 0); else maxOriginSetSize = 128;
  validateSessionOptions(options);
  if (typeof authority === 'string') authority = new URL(authority);
  assertIsObject(authority, 'authority', ['string', 'Object', 'URL']);
  const protocol = authority.protocol || options.protocol || 'https:';
  const port = `${authority.port !== '' ? authority.port : authority.protocol === 'http:' ? 80 : 443}`;
  let host = 'localhost';
  if (authority.hostname) {
    host = authority.hostname;
    if (host[0] === '[') host = host.slice(1, -1);
  } else if (authority.host) host = authority.host;

  let socket;
  if (typeof options.createConnection === 'function') socket = options.createConnection(authority, options);
  else if (protocol === 'http:') socket = net.connect({ port, host, ...options });
  else if (protocol === 'https:') socket = require('tls').connect(port, host, initializeTLSOptions(options, net.isIP(host) ? undefined : host));
  else throw new ERR_HTTP2_UNSUPPORTED_PROTOCOL(protocol);

  const session = new ClientHttp2Session(options, socket);
  session[kAuthority] = `${options.servername || host}:${port}`;
  session[kProtocol] = protocol;
  session[kMaxOriginSetSize] = maxOriginSetSize;
  if (typeof listener === 'function') session.once('connect', listener);
  return session;
}
Object.defineProperty(connect, promisify.custom, {
  __proto__: null,
  value: Object.defineProperty(function(authority, options) {
    return new Promise((resolve, reject) => {
      const session = connect(authority, options, () => { session.removeListener('error', reject); resolve(session); });
      session.once('error', reject);
    });
  }, 'name', { __proto__: null, value: 'connect', configurable: true }),
});

function createSecureServer(options, handler) { return new (secureServerClass())(options, handler); }
function createServer(options, handler) {
  if (typeof options === 'function') { handler = options; options = kEmptyObject; }
  return new Http2Server(options, handler);
}
/** The payload of a SETTINGS frame, for the HTTP2-Settings header. */
function getPackedSettings(settings) {
  assertIsObject(settings, 'settings');
  validateSettings(settings);
  updateSettingsBuffer({ ...settings });
  return binding.packSettings();
}
function getUnpackedSettings(buf, options = kEmptyObject) {
  if (!ArrayBuffer.isView(buf) || buf.length === undefined) throw new ERR_INVALID_ARG_TYPE('buf', ['Buffer', 'TypedArray'], buf);
  if (buf.length % 6 !== 0) throw new ERR_HTTP2_INVALID_PACKED_SETTINGS_LENGTH();
  const settings = {};
  for (let at = 0; at < buf.length; at += 6) {
    const id = buf[at] * 256 + buf[at + 1], value = buf[at + 2] * 2 ** 24 + buf[at + 3] * 2 ** 16 + buf[at + 4] * 256 + buf[at + 5];
    if (id === 1) settings.headerTableSize = value;
    else if (id === 2) settings.enablePush = value !== 0;
    else if (id === 3) settings.maxConcurrentStreams = value;
    else if (id === 4) settings.initialWindowSize = value;
    else if (id === 5) settings.maxFrameSize = value;
    else if (id === 6) settings.maxHeaderListSize = settings.maxHeaderSize = value;
    else if (id === 8) settings.enableConnectProtocol = value !== 0;
    else (settings.customSettings ||= {})[id] = value;
  }
  if (options != null && options.validate) validateSettings(settings);
  return settings;
}
function performServerHandshake(socket, options = kEmptyObject) { return new ServerHttp2Session(initializeOptions(options), socket, undefined); }

binding.setCallbackFunctions(onSessionInternalError, undefined, onSettings, onPing, onSessionHeaders, onFrameError, onGoawayData, onAltSvc, onOrigin, onStreamTrailers, onStreamClose);

module.exports = {
  connect, constants, createServer, createSecureServer, getDefaultSettings, getPackedSettings, getUnpackedSettings, performServerHandshake, sensitiveHeaders: kSensitiveHeaders,
  Http2Session, Http2Stream, ServerHttp2Session, Http2ServerRequest, Http2ServerResponse,
};
