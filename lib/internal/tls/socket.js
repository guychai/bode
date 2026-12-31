'use strict';
// TLSSocket, tls.Server and tls.connect(): what users and other modules see of a connection. The handle below does the work.
const { captureRejectionSymbol } = require('events');
const net = require('net');
const tls = require('tls');
const { kOwner } = require('internal/async_hooks');
const { kReinitializeHandle } = require('internal/net');
const { StreamHandle } = require('internal/stream_handle');
const { TLSWrap } = require('internal/tls/wrap');
const { copyOf } = require('internal/crypto/util');
const { SecureContext, translatePeerCertificate } = require('internal/tls/common');
const { SecureContext: Context } = require('internal/tls/context');
const { getOption } = require('internal/options');
const {
  ConnResetException,
  codes: { ERR_INTERNAL_ASSERTION, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_MULTIPLE_CALLBACK, ERR_SOCKET_CLOSED, ERR_TLS_ALPN_CALLBACK_INVALID_RESULT, ERR_TLS_ALPN_CALLBACK_WITH_PROTOCOLS, ERR_TLS_DH_PARAM_SIZE,
           ERR_TLS_HANDSHAKE_TIMEOUT, ERR_TLS_INVALID_CONTEXT, ERR_TLS_INVALID_STATE, ERR_TLS_RENEGOTIATION_DISABLED, ERR_TLS_REQUIRED_SERVER_NAME, ERR_TLS_SESSION_ATTACK, ERR_TLS_SNI_FROM_SERVER },
} = require('internal/errors');
const { validateBoolean, validateBuffer, validateFunction, validateInt32, validateNumber, validateObject, validateString, validateUint32 } = require('internal/validators');

const kConnectOptions = Symbol('connect-options'), kNoRenegotiation = Symbol('disable-renegotiation'), kErrorEmitted = Symbol('error-emitted'), kHandshakeTimeout = Symbol('handshake-timeout');
const kSecureContext = Symbol('secureContext'), kSNICallback = Symbol('snicallback'), kALPNCallback = Symbol('alpncallback'), kEnableTrace = Symbol('enableTrace');
const kPskCallback = Symbol('pskcallback'), kPskHint = Symbol('pskidentityhint'), kPendingSession = Symbol('pendingSession'), kVerified = Symbol('verified'), kSessionName = Symbol('session-servername');
const noop = () => {};
let debug = require('util').debuglog('tls', (fn) => { debug = fn; });
const sideOf = (socket) => (socket._tlsOptions.isServer ? 'server' : 'client');

// ---- sessions: what is given out says whom it is for, so that it is not used, unverified, with another server

const kClientPrefix = Buffer.from('\0nodejs:tls:session:2\0'), kServerPrefix = Buffer.from('\0nodejs:tls:server-session:2\0');
const identityOf = (options) => options?.servername || options?.host || options?.socket?._host || 'localhost';
function wrapSession(session, prefix, name, authorized) {
  if (!Buffer.isBuffer(session)) return session;
  const text = Buffer.from(name);
  // a copy of its own: whoever keeps sessions must not keep a pool of Buffers for each
  return copyOf(Buffer.concat([prefix, Buffer.from([authorized ? 1 : 0, text.length >> 8, text.length & 255]), text, session]));
}
function unwrapSession(b, prefix) {
  const at = prefix.length + 3;
  if (!Buffer.isBuffer(b) || b.length < at || !b.subarray(0, prefix.length).equals(prefix)) return undefined;
  const end = at + b.readUInt16BE(at - 2);
  return b.length < end ? undefined : { name: b.toString('utf8', at, end), authorized: (b[at - 3] & 1) !== 0, session: b.subarray(end) };
}
const toBuffer = (s) => (typeof s === 'string' ? Buffer.from(s, 'latin1') : !Buffer.isBuffer(s) && ArrayBuffer.isView(s) ? Buffer.from(s.buffer, s.byteOffset, s.byteLength) : s);
const wrapFor = (session, options, authorized) => (options?.isServer ? session && copyOf(session) : wrapSession(session, kClientPrefix, identityOf(options), authorized));
/** The session itself, if it may be used for a connection with these options. */
function reusable(session, options) {
  session = toBuffer(session);
  if (options?.isServer) return session;
  const known = unwrapSession(session, kClientPrefix), verified = options?.rejectUnauthorized !== false;
  if (known === undefined) return Buffer.isBuffer(session) && verified ? undefined : session;
  return known.name !== identityOf(options) || (!known.authorized && verified) ? undefined : known.session;
}

// ---- callbacks of the handle; `this` is the handle and `owner` its socket

const onServer = {
  onhandshakestart(now) {
    const { lastHandshakeTime: last, [kOwner]: owner } = this;
    this.lastHandshakeTime = now;
    if (last === 0) return;
    if (now - last >= tls.CLIENT_RENEG_WINDOW * 1000) this.handshakes = 1; else this.handshakes++;
    if (this.handshakes > tls.CLIENT_RENEG_LIMIT) owner._emitTLSError(new ERR_TLS_SESSION_ATTACK());
    else if (owner[kNoRenegotiation]) owner._emitTLSError(new ERR_TLS_RENEGOTIATION_DISABLED());
  },
  onhandshakedone() {
    const { [kOwner]: owner } = this;
    if (owner._newSessionPending) owner._securePending = true; else owner._finishInit();
  },
  /** The first message of a client: a session it names may be kept elsewhere. */
  onclienthello(hello) {
    const { [kOwner]: owner } = this;
    if (owner.destroyed) return;
    const name = owner[kSessionName] = owner.servername ?? '';
    const answer = once(owner, (session) => {
      const own = session == null ? session : unwrapSession(toBuffer(session), kServerPrefix);
      this.loadSession(own?.name === name ? own.session : undefined);
      this.clientHelloDone();
    });
    if (hello.sessionId.length === 0 || hello.tlsTicket) { this.clientHelloDone(); return; }
    let heard = false;
    try { heard = owner.server === null || owner.server === undefined || owner.server.emit('resumeSession', hello.sessionId, answer); } catch (err) { answer(err); return; }
    if (!heard) this.clientHelloDone();
  },
  /** The certificate is to be chosen: by name, and then the server may be asked for an OCSP response. */
  oncertcb(info) {
    const { [kOwner]: owner } = this, { servername } = info;
    if (owner.destroyed) return;
    if (!servername || !owner._SNICallback) { askOcsp(this, owner, info); return; }
    const answer = once(owner, (context) => { if (context) this.sni_context = context.context || context; askOcsp(this, owner, info); });
    try { owner._SNICallback(servername, answer); } catch (err) { owner.destroy(err); }
  },
  onnewsession(id, session) {
    const { [kOwner]: owner } = this, { server } = owner;
    if (!server) { this.newSessionDone(); return; }
    let called = false;
    const done = () => {
      if (called) return;
      called = true;
      if (owner.destroyed) return;
      if (owner._handle === null) { owner.destroy(new ERR_SOCKET_CLOSED()); return; }
      this.newSessionDone();
      owner._newSessionPending = false;
      if (owner._securePending) owner._finishInit();
      owner._securePending = false;
    };
    owner._newSessionPending = true;
    let heard = false;
    try { heard = server.emit('newSession', id, wrapSession(session, kServerPrefix, owner[kSessionName] ?? '', false), done); } catch (err) { server.emit('error', err); }
    if (!heard) done();
  },
};
/** The callback given to a listener, that takes an error or an answer, and only one of them. */
function once(socket, use) {
  let called = false;
  return (err, value) => {
    if (called) return socket.destroy(new ERR_MULTIPLE_CALLBACK());
    called = true;
    if (err) return socket.destroy(err);
    if (socket._handle === null) return socket.destroy(new ERR_SOCKET_CLOSED());
    use(value);
  };
}
function askOcsp(handle, socket, info) {
  const { server } = socket, done = () => { try { handle.certCbDone(); } catch (e) { socket.destroy(e); } };
  let context = handle.sni_context;
  context = context?.context ?? context;
  if (!context?.getCertificate?.()) context = server?._sharedCreds?.context;
  if (!info.OCSPRequest || !server || !context || server.listenerCount('OCSPRequest') === 0) { done(); return; }
  const answer = once(socket, (response) => {
    try { if (response) handle.setOCSPResponse(response); } catch (err) { socket.destroy(err); return; }
    done();
  });
  try { server.emit('OCSPRequest', context.getCertificate(), context.getIssuer(), answer); } catch (err) { socket.destroy(err); }
}
/** The protocol the server's callback picks, as its place in the list; undefined for none, which ends the connection. */
function pickProtocol(list, protocols) {
  const { [kOwner]: owner } = this;
  try {
    const picked = owner[kALPNCallback]({ servername: this.getServername(), protocols });
    if (picked === undefined) return undefined;
    const i = protocols.indexOf(picked);
    if (i === -1) throw new ERR_TLS_ALPN_CALLBACK_INVALID_RESULT(picked, protocols);
    return i;
  } catch (err) { owner.destroy(err); return undefined; }
}
const checkPsk = (psk, most) => { if (psk.length > most) throw new ERR_INVALID_ARG_VALUE('psk', psk, `Pre-shared key exceeds ${most} bytes`); };
function pskOfServer(identity, most) {
  const { [kOwner]: owner } = this;
  try {
    const r = owner[kPskCallback](owner, identity);
    if (r === null || r === undefined) return undefined;
    if (!ArrayBuffer.isView(r) && typeof r !== 'object') throw new ERR_INVALID_ARG_TYPE('ret', ['Object', 'Buffer', 'TypedArray', 'DataView'], r);
    const psk = ArrayBuffer.isView(r) ? r : r.psk;
    validateBuffer(psk, 'psk');
    checkPsk(psk, most);
    return psk;
  } catch (err) { owner.destroy(err); return undefined; }
}
function pskOfClient(hint, most, longest) {
  const { [kOwner]: owner } = this;
  try {
    const r = owner[kPskCallback](hint);
    if (r === null || r === undefined) return undefined;
    validateObject(r, 'ret');
    const { psk, identity } = r;
    validateBuffer(psk, 'psk');
    checkPsk(psk, most);
    validateString(identity, 'identity');
    if (Buffer.byteLength(identity) > longest) throw new ERR_INVALID_ARG_VALUE('identity', identity, `PSK identity exceeds ${longest} bytes`);
    return { psk, identity };
  } catch (err) { owner.destroy(err); return undefined; }
}
function onerror(err) {
  const { [kOwner]: owner } = this;
  if (owner._hadError) return;
  owner._hadError = true;
  // a client without the certificate that was asked for is turned away without an error
  if (owner._secureEstablished && owner._tlsOptions.isServer && owner._rejectUnauthorized && /peer did not return a certificate/.test(err.message)) { owner.destroy(); return; }
  owner._closeAfterHandlingError = true;
  owner.destroy(err);
}

// ---- the socket

let warnedOfTrace = false;
function wantsTrace(options) {
  if (options.enableTrace != null) { validateBoolean(options.enableTrace, 'options.enableTrace'); return options.enableTrace; }
  const on = Boolean(getOption('--trace-tls'));
  if (on && !warnedOfTrace) { warnedOfTrace = true; process.emitWarning('Enabling --trace-tls can expose sensitive data in the resulting log.'); }
  return on;
}
function TLSSocket(socket, opts) {
  const options = { ...opts }, trace = wantsTrace(options);
  if (options.ALPNProtocols) tls.convertALPNProtocols(options.ALPNProtocols, options);
  Object.assign(this, { _tlsOptions: options, _secureEstablished: false, _securePending: false, _newSessionPending: false, _controlReleased: false, secureConnecting: true, _SNICallback: null, servername: null, alpnProtocol: null,
                        authorized: false, authorizationError: null, [kALPNCallback]: null, [kSecureContext]: null, [kVerified]: false, [kPendingSession]: null });
  // what does not have a handle of ours is given one
  const wrap = !socket ? null : socket instanceof net.Socket && socket._handle ? socket : new (require('internal/js_stream_socket'))(socket);
  const busy = wrap !== null && wrap.writableLength > 0;
  this.encrypted = true;
  Reflect.apply(net.Socket, this, [{
    handle: this._wrapHandle(wrap, wrap?._handle, busy), allowHalfOpen: socket ? socket.allowHalfOpen : options.allowHalfOpen, pauseOnCreate: options.pauseOnConnect, manualStart: true,
    highWaterMark: options.highWaterMark, onread: socket ? null : options.onread, signal: options.signal, noDelay: options.noDelay, keepAlive: options.keepAlive, keepAliveInitialDelay: options.keepAliveInitialDelay,
  }]);
  this.ssl = this._handle;
  this.socket = socket ?? null;
  this.on('error', this._tlsError);
  this._init(socket, wrap);
  if (trace && this._handle) this._handle.enableTrace();
  if (busy) {
    // what its owner wrote before is still under way, and goes first
    wrap.write('', (err) => { if (err) this.destroy(err); else this._handle?.writesIssuedByPrevListenerDone(); });
  }
  process.nextTick(startReading, this, socket);
}
Object.setPrototypeOf(TLSSocket.prototype, net.Socket.prototype);
Object.setPrototypeOf(TLSSocket, net.Socket);
function startReading(self, socket) {
  if (!self._handle) return;
  // bytes that were read from it before it became ours
  if (socket?.readableLength) for (let b; self._handle && (b = socket.read()) !== null;) self._handle.receive(typeof b === 'string' ? Buffer.from(b, socket.readableEncoding ?? 'utf8') : b);
  self.read(0);
}

const proto = TLSSocket.prototype;
proto.disableRenegotiation = function disableRenegotiation() { this[kNoRenegotiation] = true; };
/** Trying the next address of a host: all begins anew with another handle. */
proto[kReinitializeHandle] = function(handle) {
  const name = this.ssl?.getServername(), session = this.ssl?.getSession();
  this._handle = this.ssl = this._wrapHandle(null, handle, false);
  this._handle[kOwner] = this;
  this._init();
  if (this._tlsOptions.enableTrace) this._handle.enableTrace();
  if (session) this.setSession(session);
  if (name) this.setServername(name);
};
proto._wrapHandle = function(wrap, handle, busy) {
  const options = this._tlsOptions, context = options.secureContext || options.credentials || tls.createSecureContext(options);
  if (!(context.context instanceof Context)) throw new ERR_TLS_INVALID_CONTEXT('context');
  handle ||= new StreamHandle(-1, options.pipe ? 'pipe' : 'tcp');
  const r = new TLSWrap(handle, context.context, Boolean(options.isServer), busy);
  r._parentWrap = wrap; r._secureContext = context; r.reading = handle.reading;
  this[kSecureContext] = context;
  if (wrap) wrap.on('close', () => this.destroy());
  return r;
};
function destroyLater() { setImmediate(() => this._destroySSL()); }
/** The handle only reports these to a socket that somebody listens to. */
function onNewListener(event) {
  if (event === 'keylog') this._handle?.enableKeylogCallback();
  else if (event === 'session' && !this._tlsOptions.isServer) this._handle?.enableSessionCallbacks();
}

let warnedOfKeylog = false, warnedOfFailure = false;
function logKeys(socket, file) {
  if (!warnedOfKeylog) { warnedOfKeylog = true; process.emitWarning(`Using --tls-keylog makes TLS connections insecure by writing secret key material to file ${file}`); }
  socket.on('keylog', (line) => require('fs').appendFile(file, line, { mode: 0o600 }, (err) => {
    if (err && !warnedOfFailure) { warnedOfFailure = true; process.emitWarning(`Failed to write TLS keylog (this warning will not be repeated): ${err}`); }
  }));
}

proto._destroySSL = function _destroySSL() {
  this.ssl?.destroySSL();
  this.ssl = null;
  const context = this[kSecureContext];
  if (context?.singleUse && context.context !== null) { context.context.close(); context.context = null; }
  this[kSecureContext] = null; this[kPendingSession] = null; this[kVerified] = false;
};

proto._init = function(socket, wrap) {
  const options = this._tlsOptions, ssl = this._handle, { isServer } = options;
  debug('%s _init', sideOf(this), 'handle?', Boolean(ssl));
  this.server = options.server;
  this._requestCert = Boolean(options.requestCert) || !isServer;
  this._rejectUnauthorized = Boolean(options.rejectUnauthorized);
  if (this._requestCert || this._rejectUnauthorized) ssl.setVerifyMode(this._requestCert, this._rejectUnauthorized);
  ssl.onkeylog = function(line) { this[kOwner].emit('keylog', line); };
  if (this.listenerCount('newListener', onNewListener) === 0) { this.on('newListener', onNewListener); this.on('close', destroyLater); }
  else for (const e of ['keylog', 'session']) if (this.listenerCount(e) > 0) Reflect.apply(onNewListener, this, [e]);
  if (isServer) {
    Object.assign(ssl, onServer);
    ssl.lastHandshakeTime = ssl.handshakes = 0;
    if (options.ALPNCallback) {
      validateFunction(options.ALPNCallback, 'options.ALPNCallback');
      this[kALPNCallback] = options.ALPNCallback;
      ssl.ALPNCallback = pickProtocol;
      ssl.enableALPNCb();
    }
    const heard = (e) => this.server && this.server.listenerCount(e) > 0;
    if (heard('resumeSession') || heard('newSession')) ssl.enableSessionCallbacks();
    if (heard('OCSPRequest')) ssl.enableCertCb();
  } else {
    ssl.onhandshakestart = noop;
    ssl.onhandshakedone = () => { debug('client onhandshakedone'); this._finishInit(); };
    ssl.onocspresponse = (response) => this.emit('OCSPResponse', response);
    ssl.onnewsession = (id, session) => {
      if (this[kVerified]) this.emit('session', wrapFor(session, this[kConnectOptions], this.authorized)); else this[kPendingSession] = session;
    };
    if (options.session) ssl.setSession(options.session);
  }
  const file = getOption('--tls-keylog');
  if (file) logKeys(this, file);
  ssl.onerror = onerror;
  const { SNICallback } = options;
  if (isServer && SNICallback && (SNICallback !== pickContext || options.server?._contexts.length)) {
    validateFunction(SNICallback, 'options.SNICallback');
    this._SNICallback = SNICallback;
    ssl.enableCertCb();
  }
  if (options.ALPNProtocols) ssl.setALPNProtocols(options.ALPNProtocols);
  if (options.pskCallback) {
    validateFunction(options.pskCallback, 'pskCallback');
    this[kPskCallback] = options.pskCallback;
    ssl.onpsk = isServer ? pskOfServer : pskOfClient;
    ssl.enablePskCallback();
    if (options.pskIdentityHint) { validateString(options.pskIdentityHint, 'options.pskIdentityHint'); ssl.setPskIdentityHint(options.pskIdentityHint); }
  }
  if (!isServer && this[kConnectOptions]?.servername) this.setServername(this[kConnectOptions].servername);
  if (options.handshakeTimeout > 0) this.setTimeout(options.handshakeTimeout, this._handleTimeout);
  if (socket instanceof net.Socket) {
    this._parent = socket;
    this.connecting = socket.connecting || !socket._handle;
    socket.once('connect', () => { this.connecting = false; if (wrap === socket) ssl.follow(socket._handle); this.emit('connect'); });
  }
  if (wrap) wrap.on('error', (err) => this._emitTLSError(err));
  else this.connecting = true;
};
proto.renegotiate = function(options, callback) {
  validateObject(options, 'options');
  if (callback !== undefined) validateFunction(callback, 'callback');
  if (this.destroyed) return undefined;
  const request = options.requestCert === undefined ? this._requestCert : Boolean(options.requestCert), reject = options.rejectUnauthorized === undefined ? this._rejectUnauthorized : Boolean(options.rejectUnauthorized);
  if (request !== this._requestCert || reject !== this._rejectUnauthorized) {
    this._handle.setVerifyMode(request, reject);
    this._requestCert = request; this._rejectUnauthorized = reject;
  }
  try { this._handle.renegotiate(); } catch (err) { if (callback) process.nextTick(callback, err); return false; }
  if (callback) this.once('secure', () => callback(null));
  return true;
};
proto.exportKeyingMaterial = function(length, label, context) {
  validateUint32(length, 'length', true);
  validateString(label, 'label');
  if (context !== undefined) validateBuffer(context, 'context');
  if (!this._secureEstablished || !this._handle) throw new ERR_TLS_INVALID_STATE();
  return this._handle.exportKeyingMaterial(length, label, context);
};
proto.setMaxSendFragment = function setMaxSendFragment(size) { validateInt32(size, 'size'); return this._handle.setMaxSendFragment(size) === 1; };
proto._handleTimeout = function() { this._emitTLSError(new ERR_TLS_HANDSHAKE_TIMEOUT()); };
proto._emitTLSError = function(err) { const e = this._tlsError(err); if (e) this.emit('error', e); };

/** Until the socket is handed to its user, errors are for whoever sets it up. */
proto._tlsError = function(err) { this.emit('_tlsError', err); return this._controlReleased ? err : null; };
proto._releaseControl = function() {
  if (this._controlReleased) return false;
  this._controlReleased = true;
  this.removeListener('error', this._tlsError);
  return true;
};
proto._finishInit = function() {
  if (!this._handle) return;
  this.alpnProtocol = this._handle.getALPNNegotiatedProtocol();
  if (this.servername === null) this.servername = this._handle.getServername();
  debug('%s _finishInit', sideOf(this), 'handle?', true, 'alpn', this.alpnProtocol, 'servername', this.servername);
  this._secureEstablished = true;
  if (this._tlsOptions.handshakeTimeout > 0) this.setTimeout(0, this._handleTimeout);
  this.emit('secure');
};
proto._start = function() {
  debug('%s _start', sideOf(this), 'handle?', Boolean(this._handle), 'connecting?', this.connecting, 'requestOCSP?', Boolean(this._tlsOptions.requestOCSP));
  if (this.connecting) { this.once('connect', this._start); return; }
  if (!this._handle) return;
  if (this._tlsOptions.requestOCSP) this._handle.requestOCSP();
  this._handle.start();
};
proto.setServername = function(name) {
  validateString(name, 'name');
  if (this._tlsOptions.isServer) throw new ERR_TLS_SNI_FROM_SERVER();
  this._handle.setServername(name);
};
proto.setSession = function(session) {
  session = reusable(session, this[kConnectOptions] || this._tlsOptions);
  if (session !== undefined) this._handle.setSession(session);
};
proto.getSession = function() { return this._handle ? wrapFor(this._handle.getSession(), this[kConnectOptions] || this._tlsOptions, this.authorized) : null; };
proto.getPeerCertificate = function(detailed) { return this._handle ? translatePeerCertificate(this._handle.getPeerCertificate(detailed)) || {} : null; };
proto.getCertificate = function() { return this._handle ? translatePeerCertificate(this._handle.getCertificate()) || {} : null; };
proto.getPeerX509Certificate = function(detailed) { void detailed; return this._handle?.getPeerX509Certificate(); };
proto.getX509Certificate = function() { return this._handle?.getX509Certificate(); };
proto.setKeyCert = function(context) { this._handle?.setKeyCert((context instanceof SecureContext ? context : tls.createSecureContext(context)).context); };
for (const name of ['getCipher', 'getSharedSigalgs', 'getEphemeralKeyInfo', 'getFinished', 'getPeerFinished', 'getProtocol', 'getTLSTicket', 'isSessionReused', 'enableTrace']) {
  proto[name] = function socketMethodProxy(...args) { return this._handle ? this._handle[name](...args) : null; };
}

// ---- the server

function onSecure() {
  this.authorized = false;
  this.authorizationError = null;
  if (this._requestCert) {
    const error = this._handle.verifyError()?.code ?? (this._handle.hasPeerCertificate() ? undefined : 'UNABLE_TO_GET_ISSUER_CERT');
    if (error === undefined) this.authorized = true;
    else { this.authorizationError = error; if (this._rejectUnauthorized) this.destroy(); }
  }
  if (!this.destroyed && this._releaseControl()) { debug('server emit secureConnection'); this.secureConnecting = false; this.server.emit('secureConnection', this); }
}
function onClientError(err) {
  if (this._controlReleased || this[kErrorEmitted]) return;
  this[kErrorEmitted] = true;
  debug('server emit tlsClientError:', err);
  this._tlsOptions.server.emit('tlsClientError', err, this);
}
function onEarlyClose(hadError) { if (!hadError && !this._controlReleased && !this[kErrorEmitted]) Reflect.apply(onClientError, this, [new ConnResetException('socket hang up')]); }
function onConnection(raw) {
  const socket = new TLSSocket(raw, {
    secureContext: this._sharedCreds, isServer: true, server: this, requestCert: this.requestCert, rejectUnauthorized: this.rejectUnauthorized, handshakeTimeout: this[kHandshakeTimeout],
    ALPNProtocols: this.ALPNProtocols, ALPNCallback: this.ALPNCallback, SNICallback: this[kSNICallback] || pickContext, enableTrace: this[kEnableTrace], pauseOnConnect: this.pauseOnConnect,
    pskCallback: this[kPskCallback], pskIdentityHint: this[kPskHint],
  });
  socket.on('secure', onSecure);
  if (this.listenerCount('keylog') > 0) socket.on('keylog', (line) => this.emit('keylog', line, socket));
  socket[kErrorEmitted] = false;
  socket.on('close', onEarlyClose);
  socket.on('_tlsError', onClientError);
  socket.on('error', onClientError);
}
/** The SNICallback of a server without one: the last context added for the name. */
function pickContext(servername, callback) { callback(null, this.server._contexts.findLast(([re]) => re.test(servername))?.[1]); }

function Server(options, listener) {
  if (!(this instanceof Server)) return new Server(options, listener);
  if (typeof options === 'function') { listener = options; options = {}; } else if (options === null || options === undefined) options = {};
  else if (typeof options !== 'object') throw new ERR_INVALID_ARG_TYPE('options', 'Object', options);
  this._contexts = [];
  this.requestCert = options.requestCert === true;
  this.rejectUnauthorized = options.rejectUnauthorized !== false;
  this.ALPNCallback = options.ALPNCallback;
  if (this.ALPNCallback && options.ALPNProtocols) throw new ERR_TLS_ALPN_CALLBACK_WITH_PROTOCOLS();
  if (options.ALPNProtocols) tls.convertALPNProtocols(options.ALPNProtocols, this);
  this.setSecureContext(options);
  this[kHandshakeTimeout] = options.handshakeTimeout || 120000;
  this[kSNICallback] = options.SNICallback;
  this[kPskCallback] = options.pskCallback;
  this[kPskHint] = options.pskIdentityHint;
  validateNumber(this[kHandshakeTimeout], 'options.handshakeTimeout');
  if (this[kSNICallback]) validateFunction(this[kSNICallback], 'options.SNICallback');
  if (this[kPskCallback]) validateFunction(this[kPskCallback], 'options.pskCallback');
  if (this[kPskHint]) validateString(this[kPskHint], 'options.pskIdentityHint');
  Reflect.apply(net.Server, this, [options, onConnection]);
  if (listener) this.on('secureConnection', listener);
  this[kEnableTrace] = options.enableTrace;
}
Object.setPrototypeOf(Server.prototype, net.Server.prototype);
Object.setPrototypeOf(Server, net.Server);
/** Options that are kept as they are, and those where nothing given is undefined. */
const kKept = ['sigalgs', 'ecdhCurve', 'privateKeyIdentifier', 'privateKeyEngine', 'certificateCompression'];
const kOrNothing = ['pfx', 'key', 'passphrase', 'cert', 'clientCertEngine', 'ca', 'minVersion', 'maxVersion', 'secureProtocol', 'crl', 'ciphers', 'dhparam', 'secureOptions'];
Server.prototype.setSecureContext = function(options) {
  validateObject(options, 'options');
  for (const k of kOrNothing) this[k] = options[k] || undefined;
  for (const k of kKept) this[k] = options[k];
  this.honorCipherOrder = options.honorCipherOrder === undefined || Boolean(options.honorCipherOrder);
  // all processes started in the same way can take up each other's sessions
  this.sessionIdContext = options.sessionIdContext || require('crypto').createHash('sha1').update(process.argv.join(' ')).digest('hex').slice(0, 32);
  if (options.sessionTimeout) this.sessionTimeout = options.sessionTimeout;
  if (options.ticketKeys) this.ticketKeys = options.ticketKeys;
  const given = {};
  for (const k of [...kOrNothing, ...kKept, 'honorCipherOrder', 'sessionIdContext', 'sessionTimeout', 'ticketKeys']) given[k] = this[k];
  this._sharedCreds = tls.createSecureContext(given);
};
Server.prototype._getServerData = function() { return { ticketKeys: this.getTicketKeys().toString('hex') }; };
Server.prototype._setServerData = function(data) { this.setTicketKeys(Buffer.from(data.ticketKeys, 'hex')); };
Server.prototype.getTicketKeys = function getTicketKeys() { return this._sharedCreds.context.getTicketKeys(); };
Server.prototype.setTicketKeys = function setTicketKeys(keys) {
  validateBuffer(keys);
  if (keys.byteLength !== 48) throw new ERR_INTERNAL_ASSERTION('Session ticket keys must be a 48-byte buffer');
  this._sharedCreds.context.setTicketKeys(keys);
};
Server.prototype.addContext = function(servername, context) {
  if (!servername) throw new ERR_TLS_REQUIRED_SERVER_NAME();
  const re = new RegExp(`^${servername.replace(/([.^$+?\-\\[\]{}])/g, '\\$1').replaceAll('*', '[^.]*')}$`, 'i');
  this._contexts.push([re, (context instanceof SecureContext ? context : tls.createSecureContext(context)).context]);
};
Server.prototype[captureRejectionSymbol] = function(err, event, socket) {
  if (event === 'secureConnection') socket.destroy(err); else Reflect.apply(net.Server.prototype[captureRejectionSymbol], this, [err, event, socket]);
};
const createServer = (options, listener) => new Server(options, listener);

// ---- the client

let warnedOfEverybody = false;
/** NODE_TLS_REJECT_UNAUTHORIZED=0 turns verification off, and says so once. */
function allowsUnauthorized() {
  const allows = process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0';
  if (allows && !warnedOfEverybody) {
    warnedOfEverybody = true;
    process.emitWarning("Setting the NODE_TLS_REJECT_UNAUTHORIZED environment variable to '0' makes TLS connections and HTTPS requests insecure by disabling certificate verification.");
  }
  return allows;
}
function onConnectSecure() {
  const options = this[kConnectOptions], key = this.getEphemeralKeyInfo();
  if (key.type === 'DH' && key.size < options.minDHSize) { this.emit('error', new ERR_TLS_DH_PARAM_SIZE(key.size)); this.destroy(); return; }
  const error = this._handle.verifyError() || (this.isSessionReused() ? undefined : options.checkServerIdentity(identityOf(options), this.getPeerCertificate(true)));
  this.authorized = !error;
  if (error) {
    this.authorizationError = error.code || error.message;
    if (options.rejectUnauthorized !== false) { this.destroy(error); return; }
  }
  if (error) debug('client emit secureConnect. rejectUnauthorized: %s, authorizationError: %s', options.rejectUnauthorized, this.authorizationError);
  else debug('client emit secureConnect. authorized:', this.authorized);
  this.secureConnecting = false;
  this.emit('secureConnect');
  this[kVerified] = true;
  const session = this[kPendingSession];
  this[kPendingSession] = null;
  if (session) this.emit('session', wrapFor(session, options, this.authorized));
  this.removeListener('end', onConnectEnd);
}
function onConnectEnd() {
  if (this._hadError) return;
  this._hadError = true;
  const { path, host, port, localAddress } = this[kConnectOptions];
  this.destroy(Object.assign(new ConnResetException('Client network socket disconnected before secure TLS connection was established'), { path, host, port, localAddress }));
}
function connect(...args) {
  const [given, callback] = net._normalizeArgs(args);
  Object.assign(given, args[1] !== null && typeof args[1] === 'object' ? args[1] : args[2]);
  const options = { rejectUnauthorized: !allowsUnauthorized(), ciphers: tls.DEFAULT_CIPHERS, checkServerIdentity: tls.checkServerIdentity, minDHSize: 1024, ...given };
  if (!options.keepAlive) options.singleUse = true;
  validateFunction(options.checkServerIdentity, 'options.checkServerIdentity');
  validateNumber(options.minDHSize, 'options.minDHSize', 1);
  const secureContext = options.secureContext || tls.createSecureContext(options), { socket, servername } = options;
  if (servername && net.isIP(servername)) throw new ERR_INVALID_ARG_VALUE('options.servername', servername, 'Setting the TLS ServerName to an IP address is not permitted.');
  options.session = reusable(options.session, options);
  options.rejectUnauthorized = options.rejectUnauthorized !== false;
  const { allowHalfOpen, rejectUnauthorized, session, ALPNProtocols, requestOCSP, enableTrace, pskCallback, highWaterMark, onread, signal, noDelay, keepAlive, keepAliveInitialDelay } = options;
  const s = new TLSSocket(socket, {
    allowHalfOpen, pipe: Boolean(options.path), secureContext, isServer: false, requestCert: true, rejectUnauthorized, session, ALPNProtocols, requestOCSP, enableTrace, pskCallback, highWaterMark, onread, signal, noDelay,
    keepAlive, keepAliveInitialDelay,
  });
  s[kConnectOptions] = options;
  if (callback) s.once('secureConnect', callback);
  if (servername) s.setServername(servername);
  if (!socket) {
    if (options.timeout) s.setTimeout(options.timeout);
    s.connect(options, s._start);
  }
  s._releaseControl();
  if (socket) s._start();
  s.on('secure', onConnectSecure);
  s.prependListener('end', onConnectEnd);
  return s;
}
module.exports = { TLSSocket, Server, createServer, connect, allowsUnauthorized };
