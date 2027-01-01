'use strict';
// The handle of a TLSSocket: a stream like those of internal/stream_handle, over another one, with a TLS connection in between.
const loop = require('internal/loop');
const { AsyncWrap, kOwner } = require('internal/async_hooks');
const { Request, EOF, letGo } = require('internal/stream_handle');
const { fromChain, legacyObject } = require('internal/crypto/x509');
const { identitiesOf } = require('internal/tls/context');
const { Connection } = require('internal/tls/engine');
const { Session } = require('internal/tls/session');
const { issuerChain, errorOf } = require('internal/tls/verify');
const groups = require('internal/tls/groups');
const { schemeText } = require('internal/tls/schemes');
const { usesSystem } = require('internal/tls/roots');

const ECANCELED = -125, EPROTO = -71, ENOTCONN = -107, EINVAL = -22, ENOBUFS = -105;
const kMostChunk = 16384;
const kProxied = ['bind', 'connect', 'connect6', 'getsockname', 'getpeername', 'setNoDelay', 'setKeepAlive', 'setTypeOfService', 'getTypeOfService', 'setBlocking', 'hasPendingRead', 'ref', 'unref', 'hasRef'];
/** Errors after which it may help to trust the certificates of the system. */
const kHinted = new Set(['UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'DEPTH_ZERO_SELF_SIGNED_CERT']);

/** More than 0 while JavaScript that is not the event loop's is above us: ticks wait until that is done, as they do for any call. */
let nesting = 0;
function nested(f) { nesting++; try { return f(); } finally { nesting--; } }

const laters = [];
let draining = false;
function runLaters() {
  draining = true;
  try { while (laters.length > 0) loop.makeCallback(laters.shift()); } finally { draining = false; }
}

class TLSWrap {
  // the keys of the connection are in these: private, so that nobody's log shows them
  #conn; #early; #stored;
  constructor(parent, context, isServer, hasActiveWrite) {
    this._parent = parent;
    this.wrap = new AsyncWrap('TLSWRAP', this);
    this.isServer = isServer;
    this.kind = 'tls'; this.closed = false; this.reading = false; this.onread = null; this.userBuffer = null;
    this.bytesRead = this.bytesWritten = 0;
    this.eof = this.started = false;
    /** Written before the handshake was over: encrypted as soon as it is. */
    this.#early = undefined;
    /** The write that is finished when all that is encrypted has gone. */
    this.current = undefined;
    this.writing = 0; this.queued = 0; this.depth = 0;
    /** The end of writing, asked for during the handshake: it waits for that. */
    this.ending = undefined;
    /** While true nothing is sent: the 'newSession' event has not been answered. */
    this.holding = false;
    /** While true the socket's owner before us still has something to write. */
    this.waitsForOwner = hasActiveWrite;
    this.wants = { __proto__: null };
    this.#conn = new Connection(context, isServer, this.hooks());
    if (isServer) this.#conn.begin();
    this.take();
  }
  take() { const { _parent: parent } = this; parent.onread = parent.kind === 'js' ? (n, buf) => nested(() => this.arrived(n, buf)) : (n, buf) => this.arrived(n, buf); parent.userBuffer = null; }
  get isStream() { return true; }
  get fd() { return this._parent.fd; }
  set fd(v) { this._parent.fd = v; }
  getAsyncId() { return this.wrap.id; }
  getProviderType() { return this.wrap.type; }
  asyncReset(resource) { this.wrap.reset(resource); }
  notify(fn, ...args) { if (typeof fn !== 'function') return; if (nesting > 0) loop.attemptIn(this.wrap, fn, this, args); else loop.makeCallbackIn(this.wrap, fn, this, ...args); }
  /** Calls back into JavaScript of the user and gives the answer. */
  ask(fn, ...args) { return this.wrap.run(() => Reflect.apply(fn, this, args)); }
  hooks() {
    const { wants, isServer } = this, self = this;
    return {
      onstart: () => this.notify(this.onhandshakestart, Math.floor(performance.now())),
      ondone: () => this.notify(this.onhandshakedone),
      onresume: () => this.cycle(),
      onflush: () => this.give?.(),
      onocsp: (response) => this.notify(this.onocspresponse, response),
      get onkeylog() { return wants.keylog ? (line) => self.notify(self.onkeylog, Buffer.from(line)) : undefined; },
      onsession: (session) => { if (!wants.session) return; if (isServer) this.holding = true; this.notify(this.onnewsession, session.id, session.encode()); },
      onname: (name) => { if (self[kOwner]) self[kOwner].servername = name; },
      // these two are asked from the event loop: by then the socket may be gone
      get onclienthello() { return wants.session && isServer ? (info, done) => { self.helloDone = done; self.#stored = undefined; self.soon(() => self.notify(self.onclienthello, { ...info, servername: info.servername ?? '' })); } : undefined; },
      get oncert() { return wants.cert ? (info, done) => { self.certDone = done; self.soon(() => self.notify(self.oncertcb, { ...info, servername: info.servername ?? '' })); } : undefined; },
      get onalpn() { return wants.alpn ? (list, names) => self.ask(self.ALPNCallback, list, names) : undefined; },
      get onpskserver() { return wants.psk && isServer ? (identity, most) => self.ask(self.onpsk, identity, most) : undefined; },
      get onpskclient() { return wants.psk && !isServer ? (hint, most, longest) => self.ask(self.onpsk, hint, most, longest) : undefined; },
      get ontrace() { return self.tracer; },
    };
  }

  // ---- bytes

  readStart() { if (this.closed) return -9; this.reading = true; return this._parent.readStart(); }
  readStop() { this.reading = false; return this._parent.readStop(); }
  receive(buf) { nested(() => this.arrived(buf.length, buf)); }
  arrived(n, buf) {
    if (this.closed || this.destroyed) return;
    if (n >= 0) { if (n > 0 && !this.eof) this.#conn.feed(buf.length === n ? buf : buf.subarray(0, n)); this.cycle(); return; }
    // the end of the stream below; without a close_notify data may be missing, but like Node we say it is the end
    if (this.eof) return;
    this.clearOut();
    if (this.eof || this.closed) return;
    this.eof = true;
    this.notify(this.onread, n, undefined);
  }
  start() { if (this.started) return; this.started = true; nested(() => { try { this.#conn.start(); } catch (e) { this.failed(e); } this.cycle(); }); }
  /** Moves what there is to move, in both directions, however it comes to be called. */
  cycle() {
    if (++this.depth > 1) return;
    for (; this.depth > 0; this.depth--) { this.clearIn(); this.clearOut(); this.clearIn(); this.encOut(); this.clearEnd(); }
  }
  clearIn() {
    if (this.#early === undefined || !this.#conn.ready) return;
    const early = this.#early;
    this.#early = undefined;
    try { this.#conn.write(early); } catch (e) { this.failed(e); }
  }
  clearOut() {
    if (this.destroyed || this.dead) return;
    // small records are put together, and given out before anything that went wrong after them
    let parts = [], size = 0, error;
    const give = this.give = () => {
      if (size === 0) return true;
      let d = parts[0];
      if (parts.length > 1 || (size < kMostChunk / 2 && d.buffer.byteLength !== size)) { d = Buffer.allocUnsafeSlow(size); let at = 0; for (const p of parts) { d.set(p, at); at += p.length; } }
      this.bytesRead += size;
      parts = []; size = 0;
      this.deliver(d);
      return !this.closed && !this.destroyed && !this.dead;
    };
    for (;;) {
      let d;
      try { d = this.#conn.read(); } catch (e) { error = e; break; }
      if (d === undefined) break;
      if (size + d.length > kMostChunk && !give()) return;
      parts.push(d); size += d.length;
    }
    if (!give()) return;
    if (error !== undefined) { this.failed(error); return; }
    if (this.#conn.closedByPeer && !this.eof) { this.eof = true; this.notify(this.onread, EOF, undefined); }
  }
  deliver(d) {
    for (let at = 0; at < d.length && !this.closed;) {
      const buf = this.userBuffer;
      if (!buf) { this.notify(this.onread, d.length - at, at === 0 ? d : d.subarray(at)); return; }
      if (buf.byteLength === 0) { this.eof = true; this.notify(this.onread, buf.buffer.detached || buf.buffer.immutable ? EINVAL : ENOBUFS, undefined); return; }
      const part = d.subarray(at, at + buf.byteLength);
      new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).set(part);
      at += part.length;
      this.notify(this.onread, part.length, buf);
    }
  }
  /** Says that nothing more comes from here, which the other side only understands after the handshake; if there still is another side. */
  clearEnd() {
    if (this.ending === undefined || (!this.eof && this.holding) || (!this.#conn.ready && !this.eof && !this.dead && !this.closed && !this.destroyed)) return;
    const { ending } = this;
    this.ending = undefined;
    if (this.closed || this.destroyed) { ending.cancel(); return; }
    this.#conn.close();
    this.encOut(true);
    const r = this._parent.shutdown((status) => ending.finish(status));
    if (r !== 0) this.later(() => ending.finish(r));
  }
  /** The connection is over. The alert goes out before anybody hears of it. */
  failed(e) {
    if (this.dead) return;
    this.dead = true;
    this.holding = false;
    // as in Node: a write that waits for the handshake tells of its failure, and nobody else does
    const waits = this.#early === undefined ? undefined : this.current;
    this.#early = undefined;
    if (waits !== undefined) this.current = undefined;
    this.encOut();
    if (waits !== undefined) waits.finish(EPROTO, e.message); else this.notify(this.onerror, e);
  }
  /** Sends what is encrypted. As in Node, it waits while there is a write under way, and all goes together after that; only what is said last (`now`) does not. */
  encOut(now = false) {
    if (this.closed || this.destroyed || this.holding || this.waitsForOwner || (this.writing > 0 && !now)) return;
    const out = this.#conn.takeOutput();
    if (out.length === 0) { if (this.writing === 0 && this.#early === undefined && this.current !== undefined) this.finishSoon(0); return; }
    const size = out.length;
    this.writing++; this.queued += size;
    const r = this._parent.write(out, (status) => this.written(status, size));
    if (r === false) return;
    if (r === true && this._parent.keepsNothing) letGo(out);
    // done already: say so later all the same, as a write takes effect after it returns
    this.later(() => this.written(r === true ? 0 : r, size));
  }
  /** Runs `fn` from the event loop. What that puts off in its turn follows at once, before more is read: a write is over before the answer to it. */
  later(fn) {
    laters.push(fn);
    if (laters.length > 1 || draining) return;
    loop.queueNative(runLaters);
  }
  /** Like later(), if there still is a connection then. */
  soon(fn) { this.later(() => { if (!this.closed && !this.destroyed && !this.dead && !this.eof) fn(); }); }
  written(status, n) {
    this.writing--; this.queued -= n;
    if (this.destroyed) status = ECANCELED;
    if (status < 0) { this.finish(status); return; }
    if (this.writing > 0) return;
    this.clearIn();
    this.encOut();
  }
  finishSoon(status) {
    if (this.finishing) return;
    if (!this.inWrite) { this.finish(status); return; }
    this.finishing = true;
    this.later(() => { this.finishing = false; this.finish(status); });
  }
  finish(status) { const req = this.current; this.current = undefined; req?.finish(status); }

  write(bytes, done) { return nested(() => this.writeIn(bytes, done)); }
  writeIn(bytes, done) {
    if (this.closed || this.destroyed) return -9;
    if (this.dead) return EPROTO;
    this.bytesWritten += bytes.length;
    const before = this.current, req = this.current = new Request('WRITEWRAP', this, done);
    // a connection inside of this one does not wait for one write before the next: they are over together
    if (before !== undefined) this.current = { finish(...how) { before.finish(...how); req.finish(...how); }, cancel() { before.cancel(); req.cancel(); } };
    this.inWrite = true;
    // whoever made the socket without connect() starts the handshake by writing
    if (!this.isServer) this.start();
    try {
      if (this.#conn.ready && this.#early === undefined) this.#conn.write(bytes); else this.#early = this.#early === undefined ? bytes : Buffer.concat([this.#early, bytes]);
      this.encOut();
    } catch (e) { this.current.cancel(); this.current = undefined; this.later(() => this.failed(e)); } finally { this.inWrite = false; }
    return false;
  }
  /** As of a StreamHandle: what is not early is sealed, and a copy. */
  get keepsNothing() { return this.#early === undefined; }
  get writeQueueSize() { return (this.#early?.length ?? 0) + (this.queued || (this._parent.writeQueueSize ?? 0)); }
  shutdown(done) {
    if (this.closed || this.destroyed) return ENOTCONN;
    if (this.ending !== undefined) return -114;
    // as in Node: it waits when there is data to go first, or when a callback of the handshake asks for it, and else cuts the handshake off
    if (!this.#conn.established && !this.dead && this.#early === undefined && this.depth === 0) return this._parent.shutdown(done);
    this.ending = new Request('SHUTDOWNWRAP', this, done);
    nested(() => this.clearEnd());
    return 0;
  }
  close(callback) {
    if (this.closed) { if (callback) loop.queueClose(callback); return undefined; }
    this.closed = true;
    const { [kOwner]: owner, _parent: parent, _parentWrap: outer } = this;
    if (owner) owner.ssl = null;
    const done = () => { this.destroySSL(); callback?.(); };
    if (outer) {
      if (outer._handle === null) { done(); return undefined; }
      if (outer._handle === parent) { outer.once('close', done); outer.destroy(); return undefined; }
    }
    return parent.close(done);
  }
  destroySSL() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.#conn.free();
    this.#early = undefined;
    const req = this.current;
    this.current = undefined;
    loop.closeTogether(() => {
      req?.cancel();
      this.ending?.cancel();
      this.ending = undefined;
      loop.queueClose(() => this.wrap.destroy());
    });
  }
  /** The socket below tried another address: its handle is a new one. */
  follow(parent) { if (!parent || parent === this._parent || this.closed) return; this._parent = parent; this.take(); }
  writesIssuedByPrevListenerDone() { this.waitsForOwner = false; nested(() => this.cycle()); }

  // ---- what is asked for before the handshake, and answers during it

  setVerifyMode(request, reject) { this.#conn.requestCert = !this.isServer || request; this.#conn.requireCert = request && reject; }
  enableSessionCallbacks() { this.wants.session = true; }
  enableCertCb() { this.wants.cert = true; }
  enableALPNCb() { this.wants.alpn = true; }
  enableKeylogCallback() { this.wants.keylog = true; }
  enablePskCallback() { this.wants.psk = true; }
  setPskIdentityHint(hint) { if (Buffer.byteLength(hint) > 256) nested(() => this.notify(this.onerror, new (require('internal/errors').codes.ERR_TLS_PSK_SET_IDENTITY_HINT_FAILED)())); else this.#conn.pskHint = hint; }
  setALPNProtocols(list) { this.#conn.alpnOffer = Buffer.from(list); }
  setServername(name) { this.#conn.wantName = name; }
  requestOCSP() { this.#conn.wantStatus = true; }
  setOCSPResponse(response) {
    if (!ArrayBuffer.isView(response)) throw Object.assign(new TypeError('OCSP response must be a buffer'), { code: 'ERR_INVALID_ARG_TYPE' });
    this.#conn.ocspResponse = Buffer.from(response.buffer, response.byteOffset, response.byteLength);
  }
  setSession(bytes) {
    if (typeof bytes === 'string') bytes = Buffer.from(bytes, 'latin1');
    if (!ArrayBuffer.isView(bytes)) throw Object.assign(new TypeError('Session must be a buffer'), { code: 'ERR_INVALID_ARG_TYPE' });
    const s = Session.decode(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), true);
    if (s !== undefined && !this.isServer) this.#conn.session = s;
  }
  loadSession(bytes) { if (bytes != null) this.#stored = Session.decode(Buffer.from(bytes)); }
  clientHelloDone() { const { helloDone } = this; this.helloDone = undefined; nested(() => helloDone?.(this.#stored)); }
  certCbDone() {
    const { certDone, sni_context: context } = this;
    if (context !== undefined && context !== null) {
      const inner = context.context ?? context;
      if (typeof inner.sealTicket !== 'function') { this.dead = true; nested(() => this.notify(this.onerror, new TypeError('Invalid SNI context'))); return; }
      this.useContext(inner);
    }
    this.certDone = undefined;
    nested(() => certDone?.());
  }
  /** Shows other certificates, and trusts others, than the context the connection began with. One with a certificate counts alone: what it does not say about trust is not taken from the other. */
  useContext(context) {
    const conn = this.#conn, { compression, trust } = conn.identity, identities = identitiesOf(context);
    conn.identity = identities.size > 0 ? { identities, trust: context.trust, compression: context.compression } : { identities: identitiesOf(conn.identity), trust: context.trust.over(trust), compression };
  }
  setKeyCert(context) { if (identitiesOf(context).size === 0 && context.trust.crls.length === 0) throw new Error('SetKeyCert'); this.useContext(context); }
  newSessionDone() { this.holding = false; nested(() => this.cycle()); }
  setMaxSendFragment(n) { if (n < 512 || n > 16384) return 0; this.#conn.fragment = n; return 1; }
  renegotiate() { nested(() => { this.#conn.renegotiate(); this.cycle(); }); }
  enableTrace() { this.tracer ??= require('internal/tls/trace').tracer(this.isServer); }

  // ---- what there is to know

  verifyError() {
    const conn = this.#conn;
    let e = conn.verify;
    if (conn.peer.length === 0) { if (conn.suite?.kx.endsWith('PSK') || (conn.resumed && conn.suite?.au !== 'NULL') || conn.outside) return undefined; e = errorOf(2); }
    if (e === undefined) return undefined;
    const error = new Error(kHinted.has(e.code) && !usesSystem() ? `${e.text}; if the root CA is installed locally, try running Node.js with --use-system-ca` : e.text);
    error.code = e.code;
    return error;
  }
  hasPeerCertificate() { return this.#conn.peer.length > 0; }
  /** What the other side sent; a client that comes back is sent nothing. */
  get sentHere() { const conn = this.#conn; return conn.resumed && !this.isServer ? [] : conn.peer; }
  getPeerCertificate(detailed) {
    const peer = this.sentHere, { identity } = this.#conn;
    if (peer.length === 0) return undefined;
    if (!detailed) return legacyObject(peer[0]);
    const chain = issuerChain(peer, identity.trust), objects = chain.map(legacyObject), last = chain[chain.length - 1];
    objects.forEach((o, i) => { if (i + 1 < objects.length) o.issuerCertificate = objects[i + 1]; else if (last.issuedBy(last)) o.issuerCertificate = o; });
    return objects[0];
  }
  /** As they were sent, whatever they have to do with each other. */
  getPeerX509Certificate() { const peer = this.sentHere; return peer.length === 0 ? undefined : fromChain(peer); }
  own() { const { identity, suite } = this.#conn, all = [...identitiesOf(identity).values()].filter((i) => i.cert); return (all.find((i) => (suite?.au === 'ECDSA') === (i.cert.keyOrNothing?.kind === 'ec')) ?? all[0])?.cert; }
  getCertificate() { const c = this.own(); return c && legacyObject(c); }
  getX509Certificate() { const c = this.own(); return c && fromChain([c]); }
  getCipher() { const { suite } = this.#conn; return suite === undefined ? undefined : { name: suite.name, standardName: suite.standardName, version: suite.versionText }; }
  getSharedSigalgs() { return this.isSessionReused() ? [] : (this.#conn.sharedSchemes ?? []).map(schemeText); }
  getEphemeralKeyInfo() {
    const conn = this.#conn, g = conn.group, info = (type, name, size) => ({ type, name, size });
    if (this.isServer) return null;
    if (g === undefined) {
      // no keys were agreed on for a session that goes on: what is known is the group it began with, by its name in TLS
      const was = conn.resumed && !conn.isNew ? groups.byId.get(conn.session.group) : undefined;
      return was === undefined || was.field ? info() : info('TLSGroup', groups.tlsName(was));
    }
    if (conn.isNew && g.bits === undefined) return info('TLSGroup', g.name);
    return g.field ? info('DH', undefined, g.bits) : info('ECDH', g.name, g.bits);
  }
  getFinished() { return this.#conn.finished && Buffer.from(this.#conn.finished); }
  getPeerFinished() { return this.#conn.peerFinished && Buffer.from(this.#conn.peerFinished); }
  getProtocol() { return this.#conn.versionText ?? null; }
  getSession() { return this.#conn.session?.encode(); }
  getTLSTicket() { const t = this.#conn.session?.ticket; return t && Buffer.from(t); }
  /** A key both sides had from elsewhere counts as well, in TLS 1.3. */
  isSessionReused() { return this.#conn.resumed || this.#conn.outside; }
  getServername() { return (this.isServer ? this.#conn.servername : this.#conn.wantName) ?? false; }
  getALPNNegotiatedProtocol() { return this.#conn.alpn ?? false; }
  exportKeyingMaterial(n, label, context) { return this.#conn.exportKeyingMaterial(n, label, context); }
}
for (const name of kProxied) TLSWrap.prototype[name] = function(...args) { return typeof this._parent[name] === 'function' ? this._parent[name](...args) : undefined; };
module.exports = { TLSWrap };
