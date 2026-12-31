'use strict';
// One side of a TLS connection as a machine that is given bytes and gives bytes: it knows nothing of sockets.
//
//   feed(bytes), read()     what arrived; the data in it, piece by piece, or undefined when more has to arrive
//   write(data), close()    data to send, and the end of it
//   takeOutput()            the bytes to be sent
//
// The handshake is a generator (client.js, server.js). It asks for one kind of message at a time, so none is taken out of
// its order; it yields while bytes or answers of callbacks are missing. Whatever goes wrong ends the connection for good.
//
// What stays for as long as the connection or a session does is a copy of its own (copyOf): a small Buffer is a piece of a
// pool of 64 KB, and keeps all of it.
const { wrap, digest, hashInfo, copyOf } = require('internal/crypto/util');
const { hmacDigest, HashHandle } = require('internal/crypto/hash');
const { Reader, kIn, u8, u16, message } = require('internal/tls/wire');
const { kAlert, SslError, badRecord, alertReceived, isKnown, unexpected, illegal } = require('internal/tls/errors');
const { sslConfigError } = require('internal/tls/ciphers');
const { Session } = require('internal/tls/session');

const kCcs = 20, kAlertType = 21, kHandshake = 22, kData = 23;
const kType = { __proto__: null, helloRequest: 0, clientHello: 1, serverHello: 2, newSessionTicket: 4, encryptedExtensions: 8, certificate: 11, serverKeyExchange: 12, certificateRequest: 13, serverHelloDone: 14, certificateVerify: 15, clientKeyExchange: 16, finished: 20, certificateStatus: 22, keyUpdate: 24, compressedCertificate: 25, messageHash: 254 };
const kNone = Buffer.alloc(0);
const kMostPlain = 16384;
/** How long each handshake message may be, by type; the limits are those of OpenSSL. */
const kMostMessage = { __proto__: null, 0: 0, 1: 131396, 2: 65607, 4: 131338, 8: 20000, 11: 102400, 12: 102400, 13: 102400, 14: 0, 15: 65539, 16: 2048, 20: 64, 22: 16384, 24: 1, 25: 102400 };
/** More came in the record after the last message under a key. */
const badLength = () => new SslError(kAlert.unexpectedMessage, 271, 'bad length');
const leftOver = () => new SslError(kAlert.unexpectedMessage, 182, 'not on record boundary');
/** After this many records under one key AES-GCM would lose strength (RFC 8446, section 5.5 allows 2^24.5). */
const kMostRecords = 2 ** 23;

/** Keys of one direction, in the binding. */
class RecordKeys {
  constructor(kind, key, iv, mac, hash, etm, version) { this.slot = sys.tlsRecord(0, kind, key, iv, mac, hash, etm ? 1 : 0, version); if (this.slot < 0) throw new SslError(kAlert.internalError, 68, 'internal error'); /* how much has to be there for the MAC to be seen at all */ this.least = etm ? mac.length : 0; }
  seal(type, data, most) { const r = sys.tlsRecord(1, this.slot, type, data, most); if (typeof r === 'number') throw new SslError(undefined, 68, 'internal error'); return wrap(r); }
  /** The contents of a whole record, or a negative number. */
  open(record) { const r = sys.tlsRecord(2, this.slot, record); return typeof r === 'number' ? r : wrap(r); }
  free() { if (this.slot >= 0) sys.tlsRecord(3, this.slot); this.slot = -1; }
}
/** What takeOutput() gave has gone out, and nobody else ever saw it: large ones make room for the next at once. */
const letGo = (out) => { if (out.length >= 4096 && out.buffer.byteLength === out.length) sys.tlsRecord(5, out.buffer); };
/** AES-CCM and ARIA-GCM, which are only used on demand. In TLS 1.2 (`old`) part of the nonce goes with the record, and its number and type are signed with it. */
class OtherKeys {
  constructor(name, key, iv, tag, old) { this.name = name; this.key = key; this.iv = iv; this.tag = tag; this.old = old; this.count = 0; }
  number() { const n = Buffer.alloc(8), at = this.count++; n.writeUInt32BE(Math.floor(at / 2 ** 32)); n.writeUInt32BE(at >>> 0, 4); return n; }
  nonce(number) {
    if (this.old) return Buffer.concat([this.iv, number]);
    const n = Buffer.from(this.iv);
    for (let i = 0; i < 8; i++) n[4 + i] ^= number[i];
    return n;
  }
  cipher(make, nonce, extra, length) { const c = new (require('internal/crypto/cipher')[make])(this.name, this.key, nonce, { authTagLength: this.tag }); c.setAAD(extra, { plaintextLength: length }); return c; }
  extra(number, type, high, low, length) { return Buffer.concat([number, Buffer.from([type, high, low, length >> 8, length & 255])]); }
  seal(type, data, most) {
    const out = [], { old } = this;
    for (let at = 0; at === 0 || at < data.length; at += most) {
      const part = data.subarray(at, at + most), inner = old ? part : Buffer.concat([part, u8(type)]), number = this.number(), n = inner.length + this.tag + (old ? 8 : 0), header = Buffer.from([old ? type : kData, 3, 3, n >> 8, n & 255]);
      const c = this.cipher('Cipheriv', this.nonce(number), old ? this.extra(number, type, 3, 3, inner.length) : header, inner.length);
      out.push(header, ...(old ? [number] : []), c.update(inner), c.final(), c.getAuthTag());
    }
    return Buffer.concat(out);
  }
  /** As that of RecordKeys: the contents, or -1 for a wrong record, -2 for one that is too long, -3 for one without a type. */
  open(record) {
    const { old } = this, from = old ? 13 : 5, n = record.length - from - this.tag;
    if (n < (old ? 0 : 1)) return -1;
    const number = this.number(), c = this.cipher('Decipheriv', this.nonce(old ? record.subarray(5, 13) : number), old ? this.extra(number, record[0], record[1], record[2], n) : record.subarray(0, 5), n);
    let r;
    try { c.setAuthTag(record.subarray(from + n)); r = c.update(record.subarray(from, from + n)); c.final(); } catch { return -1; }
    if (n > kMostPlain + (old ? 0 : 1)) return -2;
    if (old) return r;
    let end = r.length;
    while (end > 0 && r[end - 1] === 0) end--;
    return end === 0 ? -3 : r.subarray(0, end);
  }
  free() { this.key.fill(0); }
}

class Connection {
  /** `hooks` may have onstart, ondone, onflush(), onkeylog(text), onsession(session), onclienthello(info), oncert(info), onalpn(list), onocsp(response), onpsk…; see where they are called. */
  constructor(context, isServer, hooks) {
    this.context = context;
    /** Where certificates, keys and trust come from: another context may be put here during the handshake. */
    this.identity = context;
    this.isServer = isServer;
    this.hooks = hooks;
    this.min = context.min; this.max = context.max; this.options = context.options;
    this.input = kNone; this.at = 0;
    this.messages = kNone; this.room = kNone; this.used = 0; // the last two: the buffer that they are in, and how far it is full
    this.output = []; this.data = [];
    this.readKeys = this.writeKeys = undefined;
    this.version = undefined; this.first = true;
    /** ChangeCipherSpec has come, and nothing may be between it and Finished. */
    this.changed = false;
    this.fragment = kMostPlain; this.sent = 0; this.updates = 0; this.empty = 0; this.warnings = 0;
    this.flow = undefined; this.established = false;
    this.error = undefined; this.closedByPeer = false; this.closed = false;
    this.requestCert = !isServer; this.requireCert = false;
    this.peer = []; this.verify = undefined;
    this.renegotiation = undefined; // { client, server }: what was in the last Finished messages
    this.servername = undefined; this.alpn = undefined; this.alpnOffer = undefined;
    this.session = undefined; this.resumed = this.outside = false;
    this.secrets = undefined;
    this.heardAndSaid = undefined; // see transcript()
    this.given = [];
  }
  get isNew() { return this.version === 0x304; }
  /** Between the server's wish for another ClientHello and its hello there is TLS 1.3, but no key yet. A client counts the version as open then. */
  get retrying() { return this.version === 0x304 && this.readKeys === undefined; }
  get isOpen() { return this.version === undefined || (this.retrying && !this.isServer); }
  get hash() { return this.isNew || this.version === 0x303 ? this.suite.hash : 19; }

  // ---- records

  feed(bytes) {
    if (this.error || this.closedByPeer) return;
    this.input = this.at === this.input.length ? bytes : Buffer.concat([this.input.subarray(this.at), bytes]);
    this.at = 0;
  }
  takeOutput() { const { output } = this; if (output.length === 0) return kNone; this.output = []; return output.length === 1 ? output[0] : Buffer.concat(output); }
  /** The next record as { type, data }; undefined when it is not all there. */
  record() {
    const { input, at } = this, have = input.length - at;
    if (have === 0) { this.input = kNone; this.at = 0; }
    if (have < 5) return undefined;
    const type = input[at], version = input.readUInt16BE(at + 1), n = input.readUInt16BE(at + 3), { readKeys } = this;
    // in TLS 1.3 everything under a key is data on the outside, but for what older boxes in the middle want to see during the handshake, and alerts of somebody without keys
    const plain = this.isNew && ((type === kCcs && !this.established) || (type === kAlertType && this.plainAlerts)), encrypted = readKeys !== undefined && !plain;
    if (readKeys !== undefined && this.isNew) {
      if (type !== kData && !plain) throw new SslError(kAlert.unexpectedMessage, 443, 'bad record type');
      if (version !== 0x303) throw new SslError(kAlert.decodeError, 267, 'wrong version number');
    } else if (this.version === undefined) {
      // (a ClientHello as SSL 2 had it is not known here, but one that is too long is told so)
      if (this.first && this.isServer && type >= 0x80 && (version & 255) === 1 && (input.readUInt16BE(at) & 0x7fff) > kMostPlain) throw new SslError(kAlert.recordOverflow, 146, 'data length too long');
      if (this.first && this.isServer && version >> 8 === 3 && type !== kHandshake) { this.heard = version; if (have < 5 + n) return undefined; if (type !== kCcs) throw unexpected(); }
      if (version >> 8 !== 3) {
        if (!this.first) throw new SslError(kAlert.protocolVersion, 267, 'wrong version number');
        const start = input.latin1Slice(at, at + 5);
        // whoever does not speak TLS gets no answer in TLS
        if (/^(GET |POST |HEAD |PUT |PATCH|OPTIO|DELET|TRACE)/.test(start)) throw new SslError(undefined, 156, 'http request');
        throw start === 'CONNE' ? new SslError(undefined, 155, 'https proxy request') : new SslError(undefined, 267, 'wrong version number');
      }
    } else if (!this.isNew && version !== this.version) throw new SslError(type === kAlertType && version >> 8 === 3 && readKeys === undefined ? undefined : kAlert.protocolVersion, 267, 'wrong version number');
    if (n > kMostPlain + (readKeys === undefined ? 0 : this.isNew ? 256 : 320)) throw readKeys === undefined ? new SslError(kAlert.recordOverflow, 146, 'data length too long') : new SslError(kAlert.recordOverflow, 150, 'encrypted length too long');
    const known = (type >= kCcs && type <= kData) || encrypted;
    if (!known && !this.retrying) throw this.misplaced({ type });
    if (have < 5 + n) return undefined;
    if (!known) throw this.misplaced({ type });
    this.first = false;
    this.at = at + 5 + n;
    if (encrypted) this.plainAlerts = false;
    if (plain && readKeys !== undefined && n === 0 && type === kAlertType) throw badLength();
    if (!encrypted) return { type, data: input.subarray(at + 5, at + 5 + n) };
    if (n < readKeys.least) throw new SslError(kAlert.decodeError, 160, 'length too short');
    const r = readKeys.open(input.subarray(at, at + 5 + n));
    // (what is too short for a cipher never comes to it)
    if (typeof r === 'number') throw r === -1 ? badRecord(this.isNew ? readKeys instanceof OtherKeys : (readKeys instanceof OtherKeys || this.suite.enc === 'gcm') && n >= 24) : r === -2 ? new SslError(kAlert.recordOverflow, 146, 'data length too long') : new SslError(kAlert.unexpectedMessage, 443, 'bad record type');
    if (!this.isNew) return { type, data: r };
    const inner = r[r.length - 1];
    if (inner < kAlertType || inner > kData) throw new SslError(kAlert.unexpectedMessage, 443, 'bad record type');
    // (no message is empty: RFC 8446, section 5.4)
    if (r.length === 1 && (inner === kHandshake || inner === kAlertType)) throw badLength();
    return { type: inner, data: r.subarray(0, -1) };
  }
  send(type, data) {
    if (this.writeKeys !== undefined) { this.output.push(this.writeKeys.seal(type, data, this.fragment)); return; }
    // the very first record says 3.1, for servers that would stumble over anything newer
    const version = this.version === undefined ? this.heard ?? (this.spoke ? Math.min(this.max, 0x303) : type === kAlertType && data[1] !== kAlert.internalError ? 0x303 : 0x301) : this.isNew ? 0x303 : this.version;
    for (let at = 0; at < data.length; at += this.fragment) { const part = data.subarray(at, at + this.fragment); this.output.push(Buffer.from([type, version >> 8, version & 255, part.length >> 8, part.length & 255]), part); }
  }
  /** `heard`: what the first record of a client said, if there was no hello in it. `spoke`: the client has said which versions it speaks, and records follow that until one is agreed on. */
  sendAlert(level, n) { if (!this.closed) this.send(kAlertType, Buffer.from([level, n])); }
  /** New keys for what is read or written. Nothing may be left over from before the change. */
  setKeys(reading, keys) {
    if (reading) { if (this.messages.length > 0) throw this.isNew ? leftOver() : unexpected(); this.readKeys?.free(); this.readKeys = keys; } else { this.writeKeys?.free(); this.writeKeys = keys; this.sent = 0; }
  }

  // ---- TLS 1.3: keys from secrets

  setTraffic(reading, secret) {
    const { suite } = this, { hash } = suite, key = wrap(sys.tlsExpand(hash, secret, 'key', kNone, suite.bits / 8)), iv = wrap(sys.tlsExpand(hash, secret, 'iv', kNone, 12));
    this.setKeys(reading, suite.enc === 'ccm' ? new OtherKeys(suite.algorithm, key, iv, suite.tag, false) : new RecordKeys(suite.enc === 'gcm' ? 1 : 2, key, iv, kNone, 0, false, 0x304));
    if (reading) this.readSecret = secret; else this.writeSecret = secret;
  }
  derive(secret, label, context) { const { hash } = this.suite; return wrap(sys.tlsExpand(hash, secret, label, context, hashInfo(hash).length)); }
  nextTraffic(reading) { this.setTraffic(reading, this.derive(reading ? this.readSecret : this.writeSecret, 'traffic upd', kNone)); }
  finishedMac(secret, transcript) { return hmacDigest(this.suite.hash, this.derive(secret, 'finished', kNone), transcript); }
  keylog(label, secret) { const { onkeylog } = this.hooks; if (onkeylog !== undefined) onkeylog(`${label} ${this.clientRandom.toString('hex')} ${secret.toString('hex')}\n`); }

  // ---- TLS 1.2

  prf(secret, label, seed, n) { return wrap(sys.tlsPrf(this.hash, secret, Buffer.concat([Buffer.from(label), seed]), n)); }
  /** The keys of both directions; they take effect one by one. */
  makeKeys(master) {
    const { suite, version } = this, mac = suite.mac ? hashInfo(suite.mac).length : 0, key = suite.bits / 8, iv = suite.enc === 'gcm' || suite.enc === 'ccm' ? 4 : suite.enc === 'chacha' ? 12 : version === 0x301 ? 16 : 0;
    const block = this.prf(master, 'key expansion', Buffer.concat([this.serverRandom, this.clientRandom]), 2 * (mac + key + iv));
    const part = (i) => { let at = i * mac; const m = block.subarray(at, at + mac); at = 2 * mac + i * key; const k = block.subarray(at, at + key); at = 2 * (mac + key) + i * iv; const n = block.subarray(at, at + iv); return suite.enc === 'ccm' || suite.cipher === 'ARIA' ? new OtherKeys(suite.algorithm, Buffer.from(k), Buffer.from(n), suite.tag, true) : new RecordKeys(suite.enc === 'gcm' ? 3 : suite.enc === 'chacha' ? 4 : suite.cipher === 'CAMELLIA' ? 6 : 5, k, n, m, suite.mac, this.etm, version); };
    const r = { client: part(0), server: part(1) };
    block.fill(0);
    return r;
  }

  // ---- handshake messages

  /** The hash of all messages of the handshake so far. */
  transcript() {
    const { log, hash } = this;
    let t = this.heardAndSaid;
    // it goes on from the last time, unless another log was begun
    if (t === undefined || t.log !== log || t.hash !== hash) { this.forgetLog(); t = this.heardAndSaid = { log, hash, count: 0, sum: new HashHandle(sys.cryptoHash(0, hash), hash, hashInfo(hash).length) }; }
    for (; t.count < log.length; t.count++) t.sum.update(log[t.count]);
    return t.sum.copy().last();
  }
  forgetLog() { this.heardAndSaid?.sum.drop(); this.heardAndSaid = undefined; }
  sendMessage(type, ...parts) { const m = message(type, ...parts); this.hooks.ontrace?.(true, m); this.log?.push(m); this.send(kHandshake, m); }
  /** A whole message out of what arrived, as { type, body, raw }. What is wrong with its head shows before the rest is there. */
  nextMessage(types) {
    const { messages } = this;
    if (messages.length < 4) return undefined;
    const n = messages.readUIntBE(1, 3), type = messages[0];
    // asked again for what is under way already (RFC 5246, section 7.4.1.1)
    if (types !== undefined && !types.includes(type) && !(type === kType.helloRequest && n === 0 && !this.isServer && !this.isNew)) throw unexpected();
    if (n > (type === kType.newSessionTicket && !this.isNew ? 65541 : kMostMessage[type] ?? 0)) throw new SslError(kAlert.illegalParameter, 152, 'excessive message size');
    if (messages.length < 4 + n) return undefined;
    if (messages.length === 4 + n) this.messages = this.room = kNone; else this.messages = messages.subarray(4 + n);
    return { type, body: messages.subarray(4, 4 + n), raw: messages.subarray(0, 4 + n) };
  }
  /** Counts records without anything in them: some are let pass, as they always were. */
  skipEmpty() { if (++this.empty > 32) throw new SslError(kAlert.unexpectedMessage, 298, 'record too small'); }
  addMessages(data) {
    if (data.length === 0) { this.skipEmpty(); return; }
    this.empty = 0;
    const { length } = this.messages;
    if (length === 0) { this.messages = data; this.room = kNone; return; }
    // Pieces go one behind the other into room that doubles: a message may come in very many.
    if (this.used + data.length > this.room.length) {
      const room = Buffer.allocUnsafeSlow(Math.max(2 * (length + data.length), 256));
      this.messages.copy(room);
      this.room = room; this.used = length;
    }
    data.copy(this.room, this.used);
    this.used += data.length;
    this.messages = this.room.subarray(this.used - data.length - length, this.used);
  }
  /** Waits for the next message, which must be one of `types`. It is not in the transcript yet. */
  *next(...types) {
    for (;;) {
      const m = this.nextMessage(types);
      if (m !== undefined) {
        this.hooks.ontrace?.(false, m.raw);
        if (!types.includes(m.type)) continue; // HelloRequest
        return m;
      }
      const r = this.record();
      if (r === undefined) { yield; continue; }
      if (r.type !== kHandshake && this.changed) throw new SslError(kAlert.unexpectedMessage, 145, 'data between ccs and finished');
      if (r.type === kHandshake) this.addMessages(r.data);
      else if (r.type === kAlertType) { this.alert(r.data); if (this.closedByPeer) yield; } else if (r.type === kCcs && !this.isNew && r.data.length === 0) this.skipEmpty();
      else if (this.messages.length > 0) throw this.interrupted(r);
      // for boxes in the middle TLS 1.3 lets this be sent, and it means nothing
      else if (r.type === kCcs && this.mayIgnoreCcs && r.data.length === 1 && r.data[0] === 1) { if (++this.empty > 32) throw unexpected(); } else if (r.type === kData && this.established && !this.isNew && this.mayMixData) this.takeData(r.data);
      else throw this.misplaced(r);
    }
  }
  /** A record between the pieces of a message. */
  interrupted({ type }) {
    if (this.isNew && this.isOpen && type !== kCcs) return unexpected();
    if (this.isNew) return new SslError(kAlert.unexpectedMessage, 293, 'mixed handshake and non handshake data');
    if (type !== kCcs) return this.misplaced({ type });
    if (this.version === undefined && this.messages.length > 3) return unexpected();
    return this.messages.length < 4 ? new SslError(kAlert.unexpectedMessage, 103, 'bad change cipher spec') : new SslError(kAlert.unexpectedMessage, 133, 'ccs received early');
  }
  /** Why a record cannot come where a message of the handshake is waited for. */
  misplaced({ type, data }) {
    if (type !== kCcs) return this.isOpen ? unexpected() : new SslError(kAlert.unexpectedMessage, 245, 'unexpected record');
    if (this.isNew) return new SslError(kAlert.unexpectedMessage, 260, 'invalid ccs message');
    return data.length === 1 && data[0] === 1 ? unexpected() : new SslError(kAlert.unexpectedMessage, 103, 'bad change cipher spec');
  }
  /** Waits for ChangeCipherSpec of TLS 1.2 and nothing else, and changes the keys. */
  *changeCipherSpec(keys) {
    for (;;) {
      if (this.messages.length > 3) throw unexpected();
      const r = this.record();
      if (r === undefined) { yield; continue; }
      if (r.type === kAlertType) { this.alert(r.data); if (this.closedByPeer) yield; continue; }
      if (r.type === kData && this.established && this.mayMixData) { this.takeData(r.data); continue; }
      if (r.type === kHandshake) { this.addMessages(r.data); continue; }
      if (r.type !== kCcs) throw this.misplaced(r);
      if (r.data.length === 0) { this.skipEmpty(); continue; }
      if (this.messages.length > 0) throw this.interrupted(r);
      if (r.data.length !== 1 || r.data[0] !== 1) throw new SslError(kAlert.unexpectedMessage, 103, 'bad change cipher spec');
      this.setKeys(true, keys);
      this.changed = true;
      return;
    }
  }
  /** Stops the handshake until `start`'s argument is called; gives what that is called with. */
  *wait(start) {
    let done = false, value;
    this.waiting = true;
    start((v) => { if (done) return; done = true; value = v; this.waiting = false; this.hooks.onresume?.(); });
    while (!done) yield;
    return value;
  }
  takeData(data) {
    if (data.length === 0) { this.skipEmpty(); return; }
    this.empty = this.updates = this.warnings = 0;
    this.data.push(data);
  }
  alert(data) {
    // nothing comes before the client's hello
    if (this.isServer && this.version === undefined) throw unexpected();
    if (data.length !== 2) throw new SslError(kAlert.unexpectedMessage, 205, 'invalid alert');
    const [level, n] = data;
    if (n === kAlert.closeNotify && (this.isNew || level === 1 || level === 2)) { this.closedByPeer = true; return; }
    // in a handshake Node has no words for what it does not know, and takes it for the end
    if (level === 2 && !this.established && !isKnown(n)) { this.closedByPeer = true; return; }
    // in TLS 1.3 all others but one are fatal, whatever they say of themselves
    if (level === 2 || (this.isNew && n !== kAlert.userCanceled)) { this.dead = true; throw alertReceived(n); }
    if (level !== 1 && !this.isNew) throw new SslError(kAlert.illegalParameter, 246, 'unknown alert type');
    if (n === kAlert.noRenegotiation && this.flow !== undefined) throw new SslError(kAlert.handshakeFailure, 339, 'no renegotiation');
    if (++this.warnings > 5) throw new SslError(kAlert.unexpectedMessage, 409, 'too many warn alerts');
  }

  // ---- the machine

  start() { if (this.flow === undefined && !this.established) this.begin(); this.run(); }
  begin(first = undefined) {
    const { clientFlow } = require('internal/tls/client'), { serverFlow } = require('internal/tls/server');
    this.flow = this.isServer ? serverFlow(this, first) : clientFlow(this);
  }
  /** Goes on with the handshake; whether anything came of it. */
  advance() {
    if (this.waiting) return false;
    const before = this.data.length, { done } = this.flow.next();
    if (done) {
      this.flow = undefined; this.established = true;
      this.forgetLog();
      this.hooks.ondone?.();
      // sessions of TLS 1.3 come after the connection, though they are on their way already
      for (const session of this.given.splice(0)) if (!this.freed && !this.error) this.hooks.onsession?.(session);
      return true;
    }
    return this.data.length > before;
  }
  /** Lets `f` work on the connection. An error is told to the other side, and stays. */
  guard(f) {
    try { return f(); } catch (e) {
      if (e?.alert !== undefined && !this.dead) { try { this.sendAlert(2, e.alert); } catch { /* the keys are used up */ } }
      this.dead = this.closed = true;
      this.error = e;
      this.free();
      throw e;
    }
  }
  /** As far as the handshake can go without reading data. */
  run() { this.guard(() => { while (this.flow !== undefined && !this.waiting && !this.closedByPeer && this.advance()); }); }
  read() {
    if (this.data.length > 0) return this.data.shift();
    if (this.error || this.closedByPeer || this.freed) return undefined;
    return this.guard(() => {
      for (;;) {
        if (this.data.length > 0) return this.data.shift();
        if (this.closedByPeer || this.freed) return undefined;
        if (this.flow !== undefined) { if (!this.advance()) return this.data.shift(); continue; }
        if (!this.established) return undefined;
        const m = this.nextMessage();
        if (m !== undefined) { this.hooks.ontrace?.(false, m.raw); this.late(m); continue; }
        const r = this.record();
        if (r === undefined) return undefined;
        if (r.type === kHandshake) { this.addMessages(r.data); continue; }
        if (r.type === kAlertType) { this.alert(r.data); continue; }
        if (r.type === kCcs && r.data.length > 0) throw new SslError(kAlert.unexpectedMessage, 133, 'ccs received early');
        // a message must not be interrupted
        if (r.type !== kCcs && this.messages.length > 0) throw this.interrupted(r);
        this.takeData(r.data);
      }
    });
  }
  /** Messages after the handshake. */
  late({ type, body, raw }) {
    if (!this.isNew) {
      if (this.isServer ? type !== kType.clientHello : type !== kType.helloRequest) throw unexpected();
      if (!this.isServer && body.length !== 0) throw new SslError(kAlert.decodeError, 159, 'length mismatch');
      // SSL_OP_NO_RENEGOTIATION, or a peer that cannot say safely which connection it continues
      if (this.options & 0x40000000 || this.renegotiation === undefined) { this.sendAlert(1, kAlert.noRenegotiation); return; }
      // whoever got data before this may want to forbid it
      this.hooks.onflush?.();
      if (this.closed) return;
      this.begin(this.isServer ? { type, body, raw } : undefined);
      return;
    }
    if (type === kType.keyUpdate) {
      if (body.length !== 1 || body[0] > 1) throw new SslError(kAlert.illegalParameter, 122, 'bad key update');
      if (this.messages.length > 0) throw leftOver();
      if (++this.updates > 32) throw new SslError(kAlert.illegalParameter, 132, 'too many key updates');
      this.nextTraffic(true);
      if (body[0] === 1 && !this.closed) this.updateKeys(0);
      return;
    }
    if (type !== kType.newSessionTicket || this.isServer) throw unexpected();
    const r = new Reader(body), lifetime = r.uint(4), ageAdd = r.uint(4), nonce = r.vec(1), ticket = r.vec(2, 1), extensions = r.extensions(kIn.ticket);
    r.end();
    void extensions; // early data is not used, and there are no others
    if (++this.tickets > 64) return;
    if (lifetime === 0) return;
    const { hash } = this.suite;
    this.session = new Session({ ...this.session, version: 0x304, suite: this.suite, secret: wrap(sys.tlsExpand(hash, this.secrets.resumption, 'resumption', nonce, hashInfo(hash).length)), ticket: copyOf(ticket), id: digest(4, ticket), ageAdd, lifetime, time: Math.floor(Date.now() / 1000), alpn: this.alpn });
    this.hooks.onsession?.(this.session);
  }
  updateKeys(ask) { this.sendMessage(kType.keyUpdate, u8(ask)); this.nextTraffic(false); }

  /** Whether data can be sent now. */
  get ready() { return this.established && this.flow === undefined && !this.closed; }
  write(data) {
    if (data.length === 0 || !this.ready) return;
    this.guard(() => {
      this.sent += Math.ceil(data.length / this.fragment);
      if (this.isNew && this.sent > kMostRecords) this.updateKeys(0);
      this.send(kData, data);
    });
  }
  /** Says that nothing more will be sent. */
  close() { if (this.closed) return; if (!this.error) this.sendAlert(1, kAlert.closeNotify); this.closed = true; }
  /** Starts another handshake within this connection; TLS 1.3 has no such thing. */
  renegotiate() {
    if (!this.established) throw sslConfigError(66, 'called a function you should not call');
    if (this.isNew) throw sslConfigError(266, 'wrong ssl version');
    if (this.options & 0x40000000 || this.renegotiation === undefined) throw sslConfigError(339, 'no renegotiation');
    if (this.flow !== undefined) throw sslConfigError(66, 'called a function you should not call');
    if (this.isServer) this.guard(() => { this.log = undefined; this.sendMessage(kType.helloRequest); }); else { this.begin(); this.run(); }
  }
  free() {
    this.freed = this.closed = true;
    this.forgetLog();
    this.readKeys?.free(); this.writeKeys?.free();
    this.readKeys = this.writeKeys = undefined;
  }

  // ---- what is known about the connection

  exportKeyingMaterial(n, label, context) {
    if (this.isNew) {
      const { hash } = this.suite;
      // as far as HKDF goes
      if (n > 255 * hashInfo(hash).length) throw sslConfigError(259, 'internal error');
      return wrap(sys.tlsExpand(hash, this.derive(this.secrets.exporter, label, digest(hash, kNone)), 'exporter', digest(hash, context ?? kNone), n));
    }
    const seed = [this.clientRandom, this.serverRandom];
    if (context !== undefined) { if (context.length > 65535) throw illegal(); seed.push(u16(context.length), context); }
    return this.prf(this.session.secret, label, Buffer.concat(seed), n);
  }
  get versionText() { return { __proto__: null, 0x301: 'TLSv1', 0x302: 'TLSv1.1', 0x303: 'TLSv1.2', 0x304: 'TLSv1.3' }[this.version ?? this.max]; }
}
module.exports = { Connection, letGo, kType, kNone, kCcs, kHandshake, leftOver };
