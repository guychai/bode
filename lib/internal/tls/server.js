'use strict';
// The handshake of a server: what to choose from a ClientHello, and what follows in TLS 1.3 and before.
const { digest, hashInfo, wrap, copyOf } = require('internal/crypto/util');
const { random, trim, bitLength } = require('internal/crypto/keydata');
const { decrypt } = require('internal/crypto/asym');
const ciphers = require('internal/tls/ciphers');
const groups = require('internal/tls/groups');
const schemes = require('internal/tls/schemes');
const { Reader, kIn, uint, u8, u16, vec, list, extension } = require('internal/tls/wire');
const { kAlert, SslError, unexpected, illegal, badExtension, tooShort, decodeError } = require('internal/tls/errors');
const { kType, kNone, kCcs, leftOver } = require('internal/tls/engine');
const { Session } = require('internal/tls/session');
const { X, kPoints, badRenegotiation, kRetry, kDowngrade, binder, handshakeSecrets, dataSecrets, readList, keepPeer, finishRenegotiation, masterSecret, joinPsk, ourFinished, theirFinished } = require('internal/tls/client');
const { identitiesOf } = require('internal/tls/context');
const peer = require('internal/tls/peer');

const kServerOrder = 0x400000, kNoTicket = 0x4000;

/** A ClientHello, with the extensions that concern both versions taken apart. */
function readHello(c, body) {
  const r = new Reader(body, tooShort), version = r.uint(2);
  r.bad = decodeError;
  const h = { version, random: copyOf(r.take(32)), id: copyOf(r.vec(1, 0, 32)), suites: r.vec(2), compression: r.vec(1) }, block = r.b.subarray(r.at);
  if (r.left > 0) { r.vec(2); r.end(); }
  h.extensions = new Reader(block).extensions(kIn.hello);
  const x = h.extensions, lists = (id) => (x.has(id) ? readList(x.get(id), 2, badExtension) : undefined);
  if (x.has(X.serverName)) {
    // Node looks at the name itself, before anything else in the message
    const bad = () => new SslError(kAlert.decodeError, 234, 'callback failed'), n = new Reader(x.get(X.serverName), bad), all = n.sub(2);
    n.end();
    if (all.uint(1) !== 0) throw bad();
    const name = all.vec(2, 1, 255);
    all.end();
    if (name.includes(0)) throw bad();
    h.name = name.latin1Slice();
  }
  if (x.has(X.alpn)) {
    const n = new Reader(x.get(X.alpn), badExtension);
    h.alpn = n.vec(2, 2);
    n.end();
    for (const all = new Reader(h.alpn, badExtension); all.left > 0;) all.vec(1, 1);
  }
  if (x.has(X.points)) { const n = new Reader(x.get(X.points), badExtension); n.vec(1, 1); n.end(); }
  h.wantStatus = x.has(X.status) && asksStatus(x.get(X.status));
  h.schemes = lists(X.schemes);
  h.groups = lists(X.groups);
  return h;
}
/** Only OCSP is known; which responders are meant does not matter here. */
function asksStatus(body) {
  const r = new Reader(body, badExtension);
  if (r.uint(1) !== 1) return false;
  for (const all = r.sub(2); all.left > 0;) all.vec(2, 1);
  r.vec(2);
  r.end();
  return true;
}
function chooseVersion(c, h) {
  if (c.min > c.max) throw new SslError(kAlert.protocolVersion, 191, 'no protocols available');
  const { suites12, suites13, namesNever } = c.context;
  if (!namesNever && !suites12.some((s) => s.min <= c.max) && (c.max < 0x304 || suites13.length === 0)) throw new SslError(kAlert.handshakeFailure, 181, 'no ciphers available');
  const listed = h.extensions.get(X.versions), unsupported = () => new SslError(kAlert.protocolVersion, 258, 'unsupported protocol');
  let version;
  if (listed !== undefined) {
    const theirs = readList(listed, 1);
    for (let v = c.max; v >= c.min; v--) if (theirs.includes(v)) { version = v; break; }
    // a list of versions is no reason to call oneself older than TLS 1.0
    if (h.version <= 0x300) throw new SslError(kAlert.protocolVersion, 292, 'bad legacy version');
  } else if (h.version >= 0x301) version = Math.min(h.version, 0x303, c.max); // whoever speaks something later speaks this too
  if (listed === undefined && version === undefined) throw new SslError(kAlert.protocolVersion, 396, 'version too low');
  if (version === undefined || version < c.min) throw unsupported();
  return version;
}
function readSuites(c, h, version) {
  if (h.suites.length === 0) throw new SslError(kAlert.decodeError, 183, 'no ciphers specified');
  h.suites = readList(vec(2, h.suites), 2, () => new SslError(kAlert.decodeError, 151, 'error in received cipher list'));
  // a client that came back with less because something went wrong the first time (RFC 7507)
  if (h.suites.includes(0x5600) && version < c.max) throw new SslError(kAlert.inappropriateFallback, 373, 'inappropriate fallback');
}
/** The suites both sides have, in the order that counts. */
function ordered(c, suites, theirs) {
  const own = suites.filter((s) => ciphers.strongSuite(s, c.context.level));
  return c.options & kServerOrder ? own.filter((s) => theirs.includes(s.id)) : theirs.map((id) => own.find((s) => s.id === id)).filter((s) => s !== undefined);
}

function* serverFlow(c, first) {
  const again = c.established;
  c.log = [];
  c.mayIgnoreCcs = false; c.mayMixData = true;
  c.newSessions = 0;
  const m = first ?? (yield* c.next(kType.clientHello));
  c.hooks.onstart?.();
  const h = readHello(c, m.body);
  c.log.push(m.raw);
  if (!again) { c.version = undefined; c.servername = h.name; if (h.name !== undefined) c.hooks.onname?.(h.name); }
  const version = chooseVersion(c, h);
  if (again && version !== c.version) throw new SslError(kAlert.protocolVersion, 266, 'wrong ssl version');
  if (version === 0x304 && c.messages.length > 0) throw leftOver();
  readSuites(c, h, version);
  if (h.compression.length === 0) throw new SslError(kAlert.decodeError, 187, 'no compression specified');
  if (h.compression[0] !== 0 && !h.compression.includes(0)) throw illegal(342, 'required compression algorithm missing');
  c.clientRandom = h.random;
  if (withoutContext(c)) c.options |= kNoTicket;
  h.stored = undefined;
  if (!again && c.hooks.onclienthello) h.stored = yield* c.wait((done) => c.hooks.onclienthello({ sessionId: h.id, servername: h.name, tlsTicket: (h.extensions.get(X.ticket)?.length ?? 0) > 0, ocspRequest: h.wantStatus }, done));
  c.version = version;
  if (version >= 0x303 && h.schemes) {
    c.sharedSchemes = h.shared = peer.shareSchemes(c, h.schemes);
    if (h.shared.length === 0) throw new SslError(kAlert.handshakeFailure, 376, 'no shared signature algorithms');
  }
  if (version === 0x304) yield* serveNew(c, h); else yield* serveOld(c, h, again);
}
/** Asks for another context, certificate or status, as the name in the ClientHello calls for. */
function* askIdentity(c, h) {
  if (!c.hooks.oncert) return;
  yield* c.wait((done) => c.hooks.oncert({ servername: h.name, OCSPRequest: h.wantStatus }, done));
}
/** ALPN: undefined when the client did not ask or there is nothing to choose from. */
function chooseAlpn(c, h) {
  c.alpn = undefined;
  if (h.alpn === undefined) return;
  const theirs = [];
  for (const r = new Reader(h.alpn); r.left > 0;) theirs.push(r.vec(1, 1).latin1Slice());
  if (c.hooks.onalpn) {
    const at = c.hooks.onalpn(h.alpn, theirs);
    if (at !== undefined) { c.alpn = theirs[at]; return; }
  } else {
    if (!c.alpnOffer) return;
    for (const r = new Reader(c.alpnOffer); r.left > 0;) { const name = r.vec(1, 1).latin1Slice(); if (theirs.includes(name)) { c.alpn = name; return; } }
  }
  throw new SslError(kAlert.noApplicationProtocol, 235, 'no application protocol');
}
const alpnExtension = (c) => (c.alpn === undefined ? [] : [extension(X.alpn, vec(2, vec(1, Buffer.from(c.alpn, 'latin1'))))]);
/** A session is only good for the version, and the application, it was made for, and not for ever. */
const usable = (c, h, s) => s !== undefined && !s.expired && s.version === c.version && s.context.equals(c.context.sessionContext) && (s.hostname ?? '') === (h.name ?? '') &&
  // without a context nothing says whose policy the session was made under
  !withoutContext(c);
const withoutContext = (c) => (c.requestCert || c.hooks.onpskserver !== undefined) && c.context.sessionContext.length === 0;

// ---- TLS 1.3

function* serveNew(c, h) {
  if (h.compression.length !== 1) throw illegal(341, 'invalid compression algorithm');
  const { context } = c, candidates = ordered(c, context.suites13, h.suites);
  if (candidates.length === 0) throw new SslError(kAlert.handshakeFailure, 193, 'no shared cipher');
  [c.suite] = candidates;
  let psk = choosePsk(c, h, candidates);
  if (!h.extensions.has(X.share)) throw new SslError(kAlert.missingExtension, 101, 'no suitable key share');
  if (h.groups === undefined) throw new SslError(kAlert.missingExtension, 209, 'missing supported groups extension');
  let shares = readShares(h);
  const known = context.groups.filter((g) => h.groups.includes(g.id) && groups.usable(g, true, context.level));
  let group = known.find((g) => shares.has(g.id));
  if (known.length === 0) throw new SslError(kAlert.handshakeFailure, 101, 'no suitable key share');
  if (group === undefined) {
    // the client guessed wrong: it is told which group to use, once
    [group] = known;
    c.log = [Buffer.concat([u8(kType.messageHash), vec(3, digest(c.suite.hash, c.log[0]))])];
    c.sendMessage(kType.serverHello, helloBody(c, h, kRetry, [extension(X.versions, u16(0x304)), extension(X.share, u16(group.id))]));
    if (h.id.length > 0) { c.send(kCcs, u8(1)); h.ccsSent = true; }
    c.mayIgnoreCcs = true;
    const m = yield* c.next(kType.clientHello), n = readHello(c, m.body);
    readSuites(c, n, 0x304);
    if (!n.extensions.has(X.share)) throw new SslError(kAlert.missingExtension, 101, 'no suitable key share');
    if (n.version !== h.version || !n.random.equals(h.random) || !n.id.equals(h.id) || n.suites.join() !== h.suites.join() || n.name !== h.name || n.groups?.join() !== h.groups.join() || n.schemes?.join() !== h.schemes?.join() || !n.extensions.has(X.versions)) throw illegal(110, 'bad extension');
    c.log.push(m.raw);
    shares = readShares(n);
    if (shares.size !== 1 || !shares.has(group.id)) throw illegal(108, 'bad key share');
    Object.assign(h, { extensions: n.extensions });
    psk = choosePsk(c, h, [c.suite]);
  }
  if (psk !== undefined) c.suite = psk.pick;
  c.resumed = psk?.session !== undefined;
  c.outside = psk !== undefined && !c.resumed;
  yield* askIdentity(c, h);
  let own;
  if (psk === undefined) {
    if (h.schemes === undefined) throw new SslError(kAlert.missingExtension, 112, 'missing sigalgs extension');
    if (peer.pickIdentity(c, h.shared) === undefined) throw new SslError(kAlert.handshakeFailure, 118, 'no suitable signature algorithm');
  }
  chooseAlpn(c, h);
  if (c.closed) return;
  // only now: the callback may have put another certificate in place
  if (psk === undefined) own = peer.pickIdentity(c, h.shared);
  if (psk === undefined && own === undefined) throw new SslError(kAlert.handshakeFailure, 118, 'no suitable signature algorithm');

  c.serverRandom = random(32);
  c.group = group;
  const { share, secret } = group.respond(shares.get(group.id));
  c.sendMessage(kType.serverHello, helloBody(c, h, c.serverRandom, [extension(X.versions, u16(0x304)), extension(X.share, u16(group.id), vec(2, share)), ...(psk ? [extension(X.psk, u16(psk.index))] : [])]));
  if (h.id.length > 0 && !h.ccsSent) c.send(kCcs, u8(1));
  c.mayIgnoreCcs = true;
  const secrets = handshakeSecrets(c, psk?.secret, secret);
  c.setTraffic(false, secrets.server);
  c.sendMessage(kType.encryptedExtensions, vec(2, ...(h.name ? [extension(X.serverName)] : []), ...alpnExtension(c)));
  const ask = c.requestCert && psk === undefined, { compression } = c.identity;
  if (ask) {
    const names = c.identity.trust.names();
    c.sendMessage(kType.certificateRequest, vec(1, kNone), vec(2, extension(X.schemes, list(2, peer.ownSchemes(c).filter((s) => !s.weak).map((s) => s.id))), ...(compression.length ? [extension(X.compress, list(1, compression))] : []), ...(names.length ? [extension(47, vec(2, ...names.map((n) => vec(2, n))))] : [])));
  }
  if (own !== undefined) {
    const body = peer.certificateBody(c, own.id, kNone, h.wantStatus ? c.ocspResponse : undefined), theirs = h.extensions.has(X.compress) ? readList(h.extensions.get(X.compress), 1) : [], how = compression.find((x) => theirs.includes(x));
    if (how) c.sendMessage(kType.compressedCertificate, u16(how), uint(3, body.length), vec(3, peer.pack(how, body))); else c.sendMessage(kType.certificate, body);
    c.sendMessage(kType.certificateVerify, peer.signNew(c, own.scheme, own.id.key));
  }
  c.finished = copyOf(c.finishedMac(secrets.server, c.transcript()));
  c.sendMessage(kType.finished, c.finished);
  const data = dataSecrets(c, secrets.master);
  c.setTraffic(false, data.server);
  c.setTraffic(true, secrets.client);
  // a client that did not like the answer may not have keys to say so
  c.plainAlerts = true;

  if (psk?.session) keepPeer(c, psk.session); else c.peer = [];
  if (ask) {
    let m = yield* c.next(kType.certificate, ...(compression.length ? [kType.compressedCertificate] : []));
    const { certs } = peer.readNewCertificate(m.type === kType.compressedCertificate ? peer.unpack(c, m.body) : m.body, kNone, false, kAlert.decodeError);
    c.log.push(m.raw);
    if (certs.length === 0) {
      if (c.requireCert) throw new SslError(kAlert.certificateRequired, 199, 'peer did not return a certificate');
    } else {
      peer.takePeer(c, certs);
      m = yield* c.next(kType.certificateVerify);
      peer.checkNew(c, m.body);
      c.log.push(m.raw);
    }
  }
  const m = yield* c.next(kType.finished);
  peer.checkFinished(c, m.body, c.finishedMac(secrets.client, c.transcript()));
  c.peerFinished = copyOf(m.body);
  c.log.push(m.raw);
  c.mayIgnoreCcs = false;
  data.resumption = c.derive(secrets.master, 'res master', c.transcript());
  c.secrets = data;
  c.setTraffic(true, data.client);
  c.log = undefined;
  c.session = new Session({ version: 0x304, suite: c.suite, id: random(32), secret: data.resumption, peer: c.peer[0]?.raw, verify: c.verify?.number ?? 0, hostname: h.name, context: context.sessionContext, timeout: context.timeout, alpn: c.alpn, group: c.group?.id });
  if (h.extensions.has(X.pskModes) && pskModes(h).includes(1)) for (let i = psk === undefined ? 2 : c.outside || psk.renew ? 1 : 0; i > 0; i--) giveTicket(c, i);
}
const helloBody = (c, h, rnd, extensions, id = h.id) => Buffer.concat([u16(Math.min(c.version, 0x303)), rnd, vec(1, id), u16(c.suite.id), u8(0), ...(extensions.length ? [vec(2, ...extensions)] : [])]);
function readShares(h) {
  const r = new Reader(h.extensions.get(X.share)), all = r.sub(2), shares = new Map();
  r.end();
  let last = -1;
  while (all.left > 0) {
    const id = all.uint(2), share = Buffer.from(all.vec(2, 1)), at = h.groups.indexOf(id);
    // each once, only for groups that are listed, and in that order
    if (shares.has(id) || at < 0 || at < last) throw illegal(108, 'bad key share');
    last = at;
    shares.set(id, share);
  }
  return shares;
}
const pskModes = (h) => { const r = new Reader(h.extensions.get(X.pskModes)), v = r.vec(1, 1); r.end(); return v; };
/** The first key agreed on before that is known here, as { index, secret, session, pick }. Its proof must be right. */
function choosePsk(c, h, candidates) {
  const x = h.extensions.get(X.psk);
  if (x === undefined) return undefined;
  if (!h.extensions.has(X.pskModes)) throw new SslError(kAlert.missingExtension, 310, 'missing psk kex modes extension');
  if (!pskModes(h).includes(1)) return undefined;
  const r = new Reader(x), all = r.sub(2, 7), at = r.at, proofs = r.sub(2, 33), offers = [], macs = [];
  r.end();
  while (all.left > 0) { offers.push(Buffer.from(all.vec(2, 1))); all.uint(4); }
  while (proofs.left > 0) macs.push(proofs.vec(1, 32));
  if (offers.length !== macs.length) throw illegal(110, 'bad extension');
  for (let index = 0; index < offers.length && index < 16; index++) {
    const found = findPsk(c, h, offers[index]);
    if (found === undefined) continue;
    const pick = candidates.find((s) => s.hash === found.suite.hash);
    if (pick === undefined) continue;
    const { log } = c, last = log[log.length - 1], before = Buffer.concat([...log.slice(0, -1), last.subarray(0, last.length - (x.length - at))]), want = binder(found, before);
    if (macs[index].length !== want.length || !sys.cryptoEqual(macs[index], want)) throw new SslError(kAlert.decryptError, 253, 'binder does not verify');
    return { ...found, index, pick };
  }
  return undefined;
}
/** The key that goes with a name. Only names that are texts are asked for: tickets come the same way, and must not be taken for one. */
function askPsk(c, identity, most) {
  const name = identity.toString();
  return name.includes('\0') || !Buffer.from(name).equals(identity) ? undefined : c.hooks.onpskserver(name, most);
}
function findPsk(c, h, identity) {
  const psk = c.hooks.onpskserver && identity.length <= 256 ? askPsk(c, identity, 256) : undefined;
  if (psk !== undefined && psk.length > 0) return { secret: Buffer.from(psk), suite: ciphers.byId.get(0x1301), label: 'ext binder' };
  if (c.options & kNoTicket) return undefined;
  const { session, renew } = c.context.openTicket(identity) ?? {};
  return usable(c, h, session) ? { secret: session.secret, suite: session.suite, label: 'res binder', session, renew } : undefined;
}
/** A ticket with which the client can come back. The secret in it is good for nothing else. */
function giveTicket(c, i) {
  const nonce = Buffer.alloc(8), { hash } = c.suite, n = hashInfo(hash).length, ageAdd = random(4).readUInt32BE(0);
  nonce[7] = i;
  const session = new Session({ ...c.session, id: random(32), secret: wrap(sys.tlsExpand(hash, c.secrets.resumption, 'resumption', nonce, n)), ageAdd });
  const ticket = c.options & kNoTicket ? session.id : c.context.sealTicket(session);
  if (ticket === undefined) return;
  c.sendMessage(kType.newSessionTicket, uint(4, Math.min(session.timeout, 604800)), uint(4, ageAdd), vec(1, nonce), vec(2, ticket), vec(2));
  c.given.push(session);
}

// ---- up to TLS 1.2

function* serveOld(c, h, again) {
  const x = h.extensions, { context } = c;
  // the client must know what was said before in this connection, or that there was nothing
  const safe = x.get(X.renegotiation), said = safe === undefined ? undefined : new Reader(safe, badRenegotiation), scsv = h.suites.includes(0xff);
  if (again && (scsv || safe === undefined)) throw new SslError(kAlert.handshakeFailure, 338, 'unsafe legacy renegotiation disabled');
  if (said !== undefined) {
    const data = said.vec(1), want = again ? c.renegotiation.client : kNone;
    said.end();
    if (data.length !== want.length || (want.length > 0 && !sys.cryptoEqual(data, want))) throw new SslError(kAlert.handshakeFailure, 337, 'renegotiation mismatch');
  }
  const canSay = scsv || safe !== undefined, ems = x.has(X.ems) && !(c.options & 1), offered = x.get(X.ticket), tickets = offered !== undefined && !(c.options & kNoTicket) && context.level < 3;
  c.group = undefined;
  let was, renew = false;
  // SSL_OP_NO_SESSION_RESUMPTION_ON_RENEGOTIATION is what this comes to
  if (!again) {
    if (tickets && offered.length > 0) { const r = context.openTicket(offered); was = r?.session; renew = r?.renew ?? false; } else if (h.stored !== undefined && h.id.length > 0 && h.stored.id.equals(h.id)) was = h.stored;
  }
  if (was !== undefined && (!usable(c, h, was) || !h.suites.includes(was.suite.id) || !context.suites12.includes(was.suite) || !ciphers.strongSuite(was.suite, context.level) || was.suite.min > c.version || (!was.ems && ems))) was = undefined;
  if (was?.ems && !ems) throw new SslError(kAlert.handshakeFailure, 104, 'inconsistent extms');
  c.serverRandom = random(32);
  // for a client to notice that somebody made it ask for less
  if (c.max >= 0x304) { kDowngrade.copy(c.serverRandom, 24); c.serverRandom[31] = c.version === 0x303 ? 1 : 0; } else if (c.max === 0x303 && c.version < 0x303) { kDowngrade.copy(c.serverRandom, 24); c.serverRandom[31] = 0; }
  const usesPoints = () => x.has(X.points) && (c.suite.kx.startsWith('ECDHE') || c.suite.au === 'ECDSA');
  // in the order of OpenSSL
  const saysOf = (points = false, ticket = false, status = false) => [...(canSay ? [extension(X.renegotiation, vec(1, ...(again ? [c.renegotiation.client, c.renegotiation.server] : [kNone])))] : []), ...(h.name && !c.resumed ? [extension(X.serverName)] : []), ...(points ? [extension(X.points, kPoints)] : []), ...(ticket ? [extension(X.ticket)] : []), ...(status ? [extension(X.status)] : []), ...alpnExtension(c), ...(c.etm ? [extension(X.etm)] : []), ...(ems ? [extension(X.ems)] : [])];

  if (was !== undefined) {
    c.resumed = true;
    c.suite = was.suite;
    c.etm = c.suite.enc === 'cbc' && x.has(X.etm) && !(c.options & 0x80000);
    keepPeer(c, was);
    chooseAlpn(c, h);
    if (c.closed) return;
    c.sendMessage(kType.serverHello, helloBody(c, h, c.serverRandom, saysOf(false, renew)));
    if (renew) { const ticket = context.sealTicket(was) ?? kNone; c.sendMessage(kType.newSessionTicket, uint(4, was.timeout), vec(2, ticket)); }
    c.keylog('CLIENT_RANDOM', was.secret);
    const keys = c.makeKeys(was.secret);
    ourFinished(c, keys.server, was.secret, 'server finished');
    yield* c.changeCipherSpec(keys.client);
    yield* theirFinished(c, was.secret, 'client finished');
    finishRenegotiation(c, canSay);
    c.session = was;
    c.log = undefined;
    return;
  }
  c.resumed = false;
  yield* askIdentity(c, h);
  let pick = chooseOld(c, h);
  if (pick === undefined) throw new SslError(kAlert.handshakeFailure, 193, 'no shared cipher');
  c.suite = pick.suite;
  const { kx, au } = c.suite, signed = au !== 'PSK' && au !== 'NULL';
  const { identity } = c;
  chooseAlpn(c, h);
  if (c.closed) return;
  // the callback may have put another certificate in place
  if (c.identity !== identity) pick = chooseOld(c, h);
  if (pick?.suite !== c.suite) throw new SslError(kAlert.handshakeFailure, 193, 'no shared cipher');
  c.etm = c.suite.enc === 'cbc' && x.has(X.etm) && !(c.options & 0x80000);
  const id = tickets ? kNone : random(32), stapled = h.wantStatus && signed ? c.ocspResponse : undefined;
  c.sendMessage(kType.serverHello, helloBody(c, h, c.serverRandom, saysOf(usesPoints(), tickets, stapled !== undefined), id));
  if (signed) c.sendMessage(kType.certificate, vec(3, ...peer.chainOf(c, pick.id).map((cert) => vec(3, cert.raw))));
  if (stapled) c.sendMessage(kType.certificateStatus, u8(1), vec(3, stapled));

  // the server's half of the key, signed together with both randoms; or a hint which key shared before is meant
  let finish;
  const params = [], hint = kx.endsWith('PSK') ? c.pskHint ?? '' : undefined;
  if (pick.group) {
    const own = pick.group.generate();
    ({ finish } = own);
    c.group = pick.group;
    params.push(u8(3), u16(pick.group.id), vec(1, own.share));
  } else if (kx.startsWith('DHE')) {
    const { p, g } = context.dhFor(pick.id, c.suite), own = groups.dhPair(p, g, undefined);
    finish = (y) => trim(own.finish(y));
    c.group = { name: undefined, bits: bitLength(p), field: true };
    params.push(vec(2, p), vec(2, g), vec(2, own.share));
  }
  if (finish !== undefined || hint) {
    const body = Buffer.concat(params), parts = [...(hint === undefined ? [] : [vec(2, Buffer.from(hint))]), body];
    if (signed && kx !== 'RSAPSK') { const { scheme } = pick, sig = vec(2, schemes.sign(scheme, pick.id.key, Buffer.concat([c.clientRandom, c.serverRandom, body]))); parts.push(...(c.version >= 0x303 ? [u16(scheme.id)] : []), sig); }
    c.sendMessage(kType.serverKeyExchange, ...parts);
  }
  const ask = c.requestCert && au !== 'PSK' && (signed || c.requireCert);
  if (ask) {
    const own = peer.ownSchemes(c).filter((s) => !s.new), types = own.map((s) => schemes.typeOf(s.kind));
    c.sendMessage(kType.certificateRequest, vec(1, Buffer.from([1, 2, 64].filter((t) => types.includes(t)))), ...(c.version >= 0x303 ? [list(2, own.map((s) => s.id))] : []), vec(2, ...c.identity.trust.names().map((n) => vec(2, n))));
  }
  c.sendMessage(kType.serverHelloDone);

  c.peer = []; c.verify = undefined;
  let m;
  if (ask) {
    m = yield* c.next(kType.certificate);
    const certs = peer.readOldCertificate(m.body, kAlert.decodeError);
    c.log.push(m.raw);
    if (certs.length > 0) peer.takePeer(c, certs);
    else if (c.requireCert) throw new SslError(kAlert.handshakeFailure, 199, 'peer did not return a certificate');
  }
  m = yield* c.next(kType.clientKeyExchange);
  const premaster = serverExchange(c, h, m.body, pick, finish);
  c.log.push(m.raw);
  const master = masterSecret(c, premaster, ems);
  if (c.peer.length > 0) {
    const so = Buffer.concat(c.log);
    m = yield* c.next(kType.certificateVerify);
    peer.checkSignature(c, new Reader(m.body), so);
    c.log.push(m.raw);
  }
  const keys = c.makeKeys(master);
  yield* c.changeCipherSpec(keys.client);
  yield* theirFinished(c, master, 'client finished');
  const session = c.session = new Session({ version: c.version, suite: c.suite, id, secret: master, peer: c.peer[0]?.raw, verify: c.verify?.number ?? 0, hostname: h.name, context: context.sessionContext, timeout: context.timeout, ems, alpn: c.alpn, group: c.group?.id });
  if (tickets) { const ticket = context.sealTicket(session) ?? kNone; c.sendMessage(kType.newSessionTicket, uint(4, session.timeout), vec(2, ticket)); }
  ourFinished(c, keys.server, master, 'server finished');
  finishRenegotiation(c, canSay);
  c.log = undefined;
  if (id.length > 0) c.hooks.onsession?.(session);
}
/** Nothing is signed where the key decrypts, but a client that could not check a signature of it cannot check its certificate either. */
function needsScheme(c, h, kind) {
  if (h.shared !== undefined && peer.pickIdentity(c, h.shared, (id) => id.key.kind === kind) === undefined) throw new SslError(kAlert.handshakeFailure, 118, 'no suitable signature algorithm');
}
/** The first suite for which there is everything it takes, as { suite, id, scheme, group }. */
function chooseOld(c, h) {
  const { context, version } = c, own = context.groups.filter((g) => groups.usable(g, false, context.level));
  const shared = h.groups === undefined ? own.slice(0, 3) : c.options & kServerOrder ? own.filter((g) => h.groups.includes(g.id)) : h.groups.map((id) => own.find((g) => g.id === id)).filter((g) => g !== undefined);
  // a client that names no schemes of TLS 1.2 means SHA-1, which nobody should trust any more
  const forKeys = (kinds) => {
    if (version < 0x303) { for (const id of identitiesOf(c.identity).values()) if (id.key && id.cert && kinds.includes(id.key.kind) && schemes.oldScheme(id.key)) return { id, scheme: schemes.oldScheme(id.key) }; return undefined; }
    return peer.pickIdentity(c, h.shared ?? [], (id) => kinds.includes(id.key.kind) && (kinds[0] !== 'ec' || id.cert.mayUse(0x80)) && !(id.key.kind === 'ec' && h.groups && !h.groups.some((n) => { const g = groups.byId.get(n); return g !== undefined && !g.new && g.name === id.key.curve; })));
  };
  for (const suite of ordered(c, context.suites12, h.suites)) {
    if (suite.min > version || (version < 0x303 && suite.enc !== 'cbc') || (ciphers.kPsk(suite) && !c.hooks.onpskserver)) continue;
    const { kx, au } = suite, r = { suite };
    if (kx.startsWith('ECDHE')) { [r.group] = shared; if (r.group === undefined) continue; }
    if (kx === 'RSA' || kx === 'RSAPSK') { r.id = identitiesOf(c.identity).get('rsa'); if (!r.id?.key || !r.id.cert) continue; needsScheme(c, h, 'rsa'); } else if (au !== 'PSK' && au !== 'NULL') {
      const own = forKeys(schemes.kKinds[au]);
      if (own === undefined) continue;
      Object.assign(r, own);
    }
    if (kx.startsWith('DHE') && context.dhFor(r.id, suite) === undefined) continue;
    return r;
  }
  return undefined;
}
function serverExchange(c, h, body, pick, finish) {
  const { kx } = c.suite, r = new Reader(body);
  let psk, other;
  if (kx.endsWith('PSK')) {
    psk = askPsk(c, r.vec(2, 0, 256), 512);
    if (psk === undefined || psk.length === 0) throw new SslError(kAlert.unknownPskIdentity, 223, 'psk identity not found');
    psk = Buffer.from(psk);
  }
  if (kx === 'RSA' || kx === 'RSAPSK') {
    const { key } = pick.id, data = r.vec(2);
    // that something is wrong with it must not show: a wrong secret makes the Finished message wrong
    if (data.length !== key.size) throw new SslError(kAlert.decryptError, 147, 'decryption failed');
    other = random(48);
    let em;
    try { em = decrypt(key, data, { padding: 3 }); } catch { em = Buffer.alloc(key.size); }
    other = Buffer.from(sys.tlsPremaster(em, h.version, other));
    em.fill(0);
  } else if (finish !== undefined) {
    if (kx.startsWith('ECDHE')) {
      if (r.left === 0) throw new SslError(kAlert.handshakeFailure, 311, 'missing tmp ecdh key');
      const point = Buffer.from(r.vec(1));
      r.end();
      try { other = pick.group.parse(point, true); } catch (e) { throw e.reason === 'bad ecpoint' ? illegal(108, 'bad key share') : e; }
      other = finish(other);
    } else other = finish(Buffer.from(r.vec(2, 1)));
  }
  r.end();
  return psk === undefined ? other : joinPsk(other, psk);
}
module.exports = { serverFlow };
