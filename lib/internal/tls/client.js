'use strict';
// The handshake of a client: ClientHello, and what follows it in TLS 1.3 (RFC 8446) and before (RFC 5246 and its extensions).
const { digest, hashInfo, wrap, copyOf } = require('internal/crypto/util');
const { hmacDigest } = require('internal/crypto/hash');
const { random, trim, bitLength } = require('internal/crypto/keydata');
const { encrypt } = require('internal/crypto/asym');
const ciphers = require('internal/tls/ciphers');
const groups = require('internal/tls/groups');
const schemes = require('internal/tls/schemes');
const { Reader, kIn, checkPlaces, uint, u8, u16, vec, list, extension, message } = require('internal/tls/wire');
const { kAlert, SslError, unexpected, illegal, decodeError, badExtension, tooShort } = require('internal/tls/errors');
const { kType, kNone, kCcs, kHandshake, leftOver } = require('internal/tls/engine');
const { Session } = require('internal/tls/session');
const { identitiesOf } = require('internal/tls/context');
const peer = require('internal/tls/peer');

const X = { __proto__: null, serverName: 0, status: 5, groups: 10, points: 11, schemes: 13, alpn: 16, etm: 22, ems: 23, compress: 27, ticket: 35, psk: 41, versions: 43, cookie: 44, pskModes: 45, share: 51, renegotiation: 0xff01 };
/** The last bytes of the random of a server that could have done better: a sign that somebody meddled (RFC 8446, section 4.1.3). */
const kDowngrade = Buffer.from('DOWNGRD');
/** The random that makes a ServerHello a HelloRetryRequest. */
const kRetry = digest(4, Buffer.from('HelloRetryRequest'));
/** The forms of points: uncompressed, and the two that are compressed. */
const kPoints = vec(1, Buffer.from([0, 1, 2]));
const kZeros = (n) => Buffer.alloc(n);

/** Tickets of TLS 1.2 keep no keys apart from those of the server: from the third level on there are none. */
const takesTickets = (c) => !(c.options & 0x4000) && c.context.level < 3;
/** What a ClientHello says besides what changes when it has to be sent again. */
function plan(c) {
  // within a connection only TLS 1.2 and older are spoken anew
  const { context, min } = c, max = c.established ? Math.min(c.max, 0x303) : c.max, h = { version: max };
  h.new = max >= 0x304; h.old = min < 0x304;
  h.suites = [...(h.new ? context.suites13.filter((s) => ciphers.strongSuite(s, context.level)) : []), ...(h.old ? context.suites12.filter((s) => ciphers.strongSuite(s, context.level) && s.min <= max && (s.enc === 'cbc' || max >= 0x303) && (!ciphers.kPsk(s) || c.hooks.onpskclient)) : [])];
  if (h.suites.length === 0 || min > max) throw new SslError(min > max ? kAlert.protocolVersion : kAlert.internalError, min > max ? 191 : 181, min > max ? 'no protocols available' : 'no ciphers available');
  h.groups = context.groups.filter((g) => (h.new && groups.usable(g, true, context.level)) || (h.old && groups.usable(g, false, context.level)));
  if (h.new && !h.groups.some((g) => !g.old)) throw new SslError(kAlert.internalError, 295, 'no suitable groups');
  if (!h.groups.some((g) => !g.new)) h.suites = h.suites.filter((s) => !s.kx.startsWith('ECDHE'));
  if (h.suites.length === 0) throw new SslError(kAlert.internalError, 181, 'no ciphers available');
  h.schemes = peer.ownSchemes(c);
  if (max >= 0x303 && h.schemes.length === 0) throw new SslError(kAlert.internalError, 118, 'no suitable signature algorithm');
  // a server could not prove that it is the one with the certificate
  if (h.old) {
    const types = new Set(h.schemes.map((s) => schemes.typeOf(s.kind)));
    h.suites = h.suites.filter((s) => !(s.au in schemes.kKinds) || types.has(schemes.typeOf(schemes.kKinds[s.au][0])));
    if (h.suites.length === 0) throw new SslError(kAlert.internalError, 181, 'no ciphers available');
  }
  const { session } = c;
  // a session goes only where its version and suite are still wanted
  if (session !== undefined && !session.expired && session.version >= min && session.version <= max && h.suites.some((s) => s === session.suite || (session.version === 0x304 && s.min === 0x304 && s.hash === session.suite.hash))) h.session = session;
  h.random = random(32);
  h.id = h.session !== undefined && h.session.version < 0x304 ? (h.session.ticket ? digest(4, h.session.ticket) : h.session.id) : h.new ? random(32) : kNone;
  if (h.session?.version < 0x304 && (h.id.length === 0 || (h.session.ticket && !takesTickets(c)))) { h.session = undefined; h.id = h.new ? random(32) : kNone; }
  if (h.new && !c.established) h.shares = (context.shares?.filter((g) => h.groups.includes(g)) ?? h.groups.filter((g) => groups.usable(g, true, context.level)).slice(0, 1)).map((g) => ({ g, ...g.generate() }));
  if (h.shares?.length === 0) throw new SslError(kAlert.internalError, 101, 'no suitable key share');
  if (h.new && c.hooks.onpskclient) {
    const r = c.hooks.onpskclient(null, 256, 256), suite = h.suites.find((s) => s.id === 0x1301);
    if (r !== undefined && suite !== undefined) h.outside = { identity: Buffer.from(r.identity), secret: Buffer.from(r.psk), suite };
  }
  return h;
}
/** A ticket is good for a week at most (RFC 8446, 4.6.1), whatever the server says, and one from the future is not. */
const inTime = ({ time, lifetime }) => { const age = Math.floor(Date.now() / 1000) - time; return age >= 0 && age <= Math.min(lifetime, 604800); };
function clientHello(c, h) {
  const ext = [], sent = h.sent = new Set(), put = (id, ...body) => { ext.push(extension(id, ...body)); sent.add(id); };
  // the same as OpenSSL says, and in the same order: some look at a client by that
  if (h.old) put(X.renegotiation, vec(1, c.renegotiation?.client ?? kNone));
  if (c.wantName) put(X.serverName, vec(2, u8(0), vec(2, Buffer.from(c.wantName))));
  const curves = h.groups.length > 0 && h.suites.some((s) => s.min === 0x304 || s.kx.startsWith('ECDHE') || s.au === 'ECDSA');
  if (curves) put(X.points, kPoints);
  if (curves) put(X.groups, list(2, h.groups.map((g) => g.id)));
  if (takesTickets(c)) put(X.ticket, h.session?.version < 0x304 && h.session.ticket ? h.session.ticket : kNone);
  if (c.wantStatus) put(X.status, u8(1), u16(0), u16(0));
  if (c.alpnOffer) put(X.alpn, vec(2, c.alpnOffer));
  if (!(c.options & 0x80000)) put(X.etm);
  if (!(c.options & 1)) put(X.ems);
  if (c.max >= 0x303) put(X.schemes, list(2, h.schemes.map((s) => s.id)));
  if (h.new) {
    const versions = [];
    for (let v = c.max; v >= Math.max(c.min, 0x301); v--) versions.push(v);
    put(X.versions, list(1, versions));
    put(X.pskModes, vec(1, u8(1)));
    put(X.share, vec(2, ...h.shares.map(({ g, share }) => Buffer.concat([u16(g.id), vec(2, share)]))));
    if (h.cookie) put(X.cookie, h.cookie);
    if (c.context.compression.length > 0) put(X.compress, list(1, c.context.compression));
  }
  // keys agreed on before; each proves with a hash of this message that it is really there. Must be the last one
  const psks = h.psks = [];
  if (h.new && h.session?.version === 0x304 && h.session.ticket && h.session.secret.length > 0 && inTime(h.session) && (h.suite === undefined || h.suite.hash === h.session.suite.hash)) {
    const { session: s } = h, age = Math.max(0, Date.now() - s.time * 1000);
    psks.push({ identity: s.ticket, age: (age % 2 ** 32 + (s.ageAdd ?? 0)) % 2 ** 32, secret: s.secret, suite: s.suite, label: 'res binder', session: s });
  }
  if (h.outside && (h.suite === undefined || h.suite.hash === h.outside.suite.hash)) psks.push({ ...h.outside, age: 0, label: 'ext binder' });
  let tail = 0;
  if (psks.length > 0) {
    const binders = vec(2, ...psks.map((p) => vec(1, kZeros(hashInfo(p.suite.hash).length))));
    put(X.psk, vec(2, ...psks.map((p) => Buffer.concat([vec(2, p.identity), uint(4, p.age)]))), binders);
    tail = binders.length;
  }
  const m = message(kType.clientHello, u16(Math.min(c.max, 0x303)), h.random, vec(1, h.id), list(2, [...h.suites.map((s) => s.id)]), Buffer.from([1, 0]), vec(2, ...ext));
  if (tail > 0) {
    const before = Buffer.concat([...c.log, m.subarray(0, -tail)]);
    let at = m.length - tail + 2;
    for (const p of psks) { const b = binder(p, before); m[at] = b.length; b.copy(m, at + 1); at += 1 + b.length; }
  }
  return m;
}
/** The proof for a key agreed on before, over the ClientHello without the proofs. */
function binder({ secret, suite: { hash }, label }, before) {
  const n = hashInfo(hash).length, expand = (s, l, context) => wrap(sys.tlsExpand(hash, s, l, context, n));
  const early = hmacDigest(hash, kZeros(n), secret), key = expand(early, label, digest(hash, kNone));
  return hmacDigest(hash, expand(key, 'finished', kNone), digest(hash, before));
}

function sendHello(c, h) {
  const m = clientHello(c, h);
  c.hooks.ontrace?.(true, m);
  c.log.push(m);
  c.send(kHandshake, m);
  c.spoke = true;
}
const badLength = () => new SslError(kAlert.decodeError, 271, 'bad length');
function readServerHello(body, h) {
  const r = new Reader(body), s = { version: r.uint(2), random: r.take(32), id: r.vec(1) };
  if (s.id.length > 32) throw illegal(300, 'ssl3 session id too long');
  s.suite = r.uint(2); s.compression = r.uint(1);
  r.bad = badLength;
  // (a hello that calls itself anything but 3.3 is none that asks for another, whatever its random)
  s.retry = h.new && s.version === 0x303 && s.random.equals(kRetry);
  const from = r.at;
  if (r.left > 0) r.vec(2);
  r.end();
  s.extensions = new Reader(body.subarray(from)).extensions(s.retry ? kIn.retry : kIn.old | kIn.new, h.sent);
  return s;
}

const wrongSuite = (id) => (ciphers.byId.has(id) ? illegal(261, 'wrong cipher returned') : illegal(248, 'unknown cipher returned'));
/** Whether the server goes on with the session of before TLS 1.3 that the client offered. */
const goesOn = (h, s) => h.session !== undefined && h.session.version < 0x304 && s.id.length > 0 && s.id.equals(h.id);
/** What the server chose with an extension: that can only be TLS 1.3. */
function chosenVersion(h, s) {
  const r = new Reader(s.extensions.get(X.versions)), version = r.uint(2);
  r.end();
  if (!h.new || version !== 0x304) throw illegal(116, 'bad protocol version number');
  return version;
}

function* clientFlow(c) {
  c.log = [];
  const again = c.established, h = plan(c);
  // (RFC 8446 lets a client pass over one before the server's hello too, but OpenSSL refuses it there)
  c.mayIgnoreCcs = false; c.mayMixData = true;
  c.clientRandom = h.random;
  c.hooks.onstart?.();
  sendHello(c, h);
  let m = yield* c.next(kType.serverHello), s = readServerHello(m.body, h);
  let version = s.version;
  if (s.extensions.has(X.versions)) {
    // (what it called itself otherwise does not matter)
    if (version === 0x300) throw new SslError(kAlert.protocolVersion, 258, 'unsupported protocol');
    version = chosenVersion(h, s);
  } else if (version > 0x303) throw new SslError(kAlert.protocolVersion, 258, 'unsupported protocol');
  if (version < c.min || version > c.max || (again && version !== c.version)) throw new SslError(kAlert.protocolVersion, 258, 'unsupported protocol');
  if (version < 0x304 && c.max > version && (c.max >= 0x304 || version < 0x303) && s.random.subarray(24, 31).equals(kDowngrade) && s.random[31] <= 1) throw illegal(373, 'inappropriate fallback');
  if (version === 0x304) {
    if (s.compression !== 0) throw illegal(341, 'invalid compression algorithm');
    if (!s.id.equals(h.id)) throw illegal(999, 'invalid session id');
  }
  if (!s.retry) {
    checkPlaces(s.extensions, version === 0x304 ? kIn.new : kIn.old);
    if (version === 0x304 && c.messages.length > 0) throw leftOver();
  }
  const suite = h.suites.find((x) => x.id === s.suite);
  if (suite === undefined) throw wrongSuite(s.suite);
  if (suite.min > version || (suite.min === 0x304) !== (version === 0x304)) throw illegal(261, 'wrong cipher returned');
  if (s.compression !== 0) throw goesOn(h, s) ? illegal(344, 'old session compression algorithm not returned') : illegal(343, 'compression disabled');
  c.version = version; c.suite = suite;
  c.log.push(m.raw);
  if (version < 0x304) yield* finishOld(c, h, s, again); else {
    if (again) throw unexpected();
    c.mayIgnoreCcs = true;
    if (s.retry) {
      retry(c, h, s);
      m = yield* c.next(kType.serverHello);
      s = readServerHello(m.body, h);
      if (s.retry) throw unexpected();
      if (c.messages.length > 0) throw leftOver();
      if (!s.extensions.has(X.versions)) throw new SslError(kAlert.protocolVersion, 266, 'wrong ssl version');
      chosenVersion(h, s);
      if (s.compression !== 0) throw illegal(341, 'invalid compression algorithm');
      if (!s.id.equals(h.id)) throw illegal(999, 'invalid session id');
      checkPlaces(s.extensions, kIn.new);
      if (s.suite !== suite.id) throw wrongSuite(s.suite);
      c.log.push(m.raw);
    }
    yield* finishNew(c, h, s);
  }
}

// ---- TLS 1.3

/** The server wants another ClientHello: with a share of the group it names, or its cookie. */
function retry(c, h, s) {
  const share = s.extensions.get(X.share), cookie = s.extensions.get(X.cookie);
  if (share === undefined && cookie === undefined) throw illegal(301, 'no change following hrr');
  if (share !== undefined) {
    const r = new Reader(share), id = r.uint(2), g = h.groups.find((x) => x.id === id);
    r.end();
    if (g === undefined || g.old || h.shares.some((x) => x.g === g)) throw illegal(108, 'bad key share');
    h.shares = [{ g, ...g.generate() }];
  }
  if (cookie !== undefined) { const r = new Reader(cookie); r.vec(2, 1); r.end(); h.cookie = Buffer.from(cookie); }
  h.suite = c.suite;
  // the first message goes on as its hash alone
  c.log = [message(kType.messageHash, digest(c.suite.hash, c.log[0])), c.log[1]];
  if (!h.ccsSent) { c.send(kCcs, u8(1)); h.ccsSent = true; }
  sendHello(c, h);
}
const withoutPsk = [];
/** The secrets of the handshake and those derived from them. */
function handshakeSecrets(c, psk, shared) {
  const { suite: { hash } } = c, n = hashInfo(hash).length, nothing = digest(hash, kNone), before = (early) => c.derive(early, 'derived', nothing);
  // without a key that both had before, this is the same for all
  const salt = psk === undefined ? withoutPsk[hash] ??= before(hmacDigest(hash, kZeros(n), kZeros(n))) : before(hmacDigest(hash, kZeros(n), psk));
  const start = hmacDigest(hash, salt, shared), so = c.transcript();
  const r = { client: c.derive(start, 'c hs traffic', so), server: c.derive(start, 's hs traffic', so), master: hmacDigest(hash, before(start), kZeros(n)) };
  c.keylog('SERVER_HANDSHAKE_TRAFFIC_SECRET', r.server); c.keylog('CLIENT_HANDSHAKE_TRAFFIC_SECRET', r.client);
  return r;
}
/** Those for data: from everything up to the server's Finished. */
function dataSecrets(c, master) {
  const so = c.transcript(), r = { client: c.derive(master, 'c ap traffic', so), server: c.derive(master, 's ap traffic', so), exporter: c.derive(master, 'exp master', so) };
  c.keylog('EXPORTER_SECRET', r.exporter); c.keylog('SERVER_TRAFFIC_SECRET_0', r.server); c.keylog('CLIENT_TRAFFIC_SECRET_0', r.client);
  return r;
}
function* finishNew(c, h, s) {
  let psk;
  if (s.extensions.has(X.psk)) {
    const r = new Reader(s.extensions.get(X.psk)), i = r.uint(2);
    r.end();
    psk = h.psks[i];
    if (psk === undefined || psk.suite.hash !== c.suite.hash) throw illegal(110, 'bad psk identity');
  }
  // only the kind of resumption that also agrees on new keys was offered
  if (!s.extensions.has(X.share)) throw new SslError(kAlert.missingExtension, 101, 'no suitable key share');
  const r = new Reader(s.extensions.get(X.share)), id = r.uint(2), mine = h.shares.find((x) => x.g.id === id);
  if (mine === undefined) throw illegal(108, 'bad key share');
  const theirs = r.vec(2, 1);
  r.end();
  const secrets = handshakeSecrets(c, psk?.secret, mine.finish(theirs));
  c.group = mine.g;
  c.serverRandom = copyOf(s.random);
  h.shares = undefined;
  c.setTraffic(true, secrets.server);
  c.resumed = psk?.session !== undefined;
  c.outside = psk !== undefined && !c.resumed;

  let m = yield* c.next(kType.encryptedExtensions);
  const er = new Reader(m.body), ee = er.extensions(kIn.encrypted, h.sent);
  er.end();
  if (ee.get(X.serverName)?.length > 0) throw badExtension();
  takeAlpn(c, ee.get(X.alpn));
  c.log.push(m.raw);

  let request, stapled;
  if (psk === undefined) {
    const packed = c.context.compression.length > 0 ? [kType.compressedCertificate] : [];
    m = yield* c.next(kType.certificateRequest, kType.certificate, ...packed);
    if (m.type === kType.certificateRequest) {
      const q = new Reader(m.body);
      if (q.vec(1).length !== 0) throw illegal(268, 'wrong context');
      const x = q.extensions(kIn.request), sig = x.get(X.schemes);
      q.end();
      if (sig === undefined) throw new SslError(kAlert.missingExtension, 112, 'missing sigalgs extension');
      request = { schemes: readList(sig, 2, badExtension), compress: x.has(X.compress) ? readList(x.get(X.compress), 1, badExtension) : [] };
      c.sharedSchemes = peer.shareSchemes(c, request.schemes);
      c.log.push(m.raw);
      m = yield* c.next(kType.certificate, ...packed);
    }
    const got = peer.readNewCertificate(m.type === kType.compressedCertificate ? peer.unpack(c, m.body) : m.body, kNone, c.wantStatus, kAlert.badCertificate);
    if (got.certs.length === 0) throw new SslError(kAlert.decodeError, 159, 'length mismatch');
    stapled = got.stapled;
    peer.takePeer(c, got.certs);
    c.log.push(m.raw);
    m = yield* c.next(kType.certificateVerify);
    peer.checkNew(c, m.body);
    c.log.push(m.raw);
  } else if (psk.session !== undefined) keepPeer(c, psk.session);
  m = yield* c.next(kType.finished);
  peer.checkFinished(c, m.body, c.finishedMac(secrets.server, c.transcript()));
  c.peerFinished = copyOf(m.body);
  c.log.push(m.raw);
  c.mayIgnoreCcs = false;
  if (c.wantStatus && psk === undefined) c.hooks.onocsp?.(stapled ?? null);

  const data = dataSecrets(c, secrets.master);
  if (!h.ccsSent && h.id.length > 0) c.send(kCcs, u8(1));
  c.setTraffic(false, secrets.client);
  if (request !== undefined) {
    const own = peer.pickIdentity(c, peer.shareSchemes(c, request.schemes)), body = peer.certificateBody(c, own?.id, kNone), how = own && c.context.compression.find((x) => request.compress.includes(x));
    if (how) c.sendMessage(kType.compressedCertificate, u16(how), uint(3, body.length), vec(3, peer.pack(how, body))); else c.sendMessage(kType.certificate, body);
    if (own !== undefined) c.sendMessage(kType.certificateVerify, peer.signNew(c, own.scheme, own.id.key));
  }
  c.finished = copyOf(c.finishedMac(secrets.client, c.transcript()));
  c.sendMessage(kType.finished, c.finished);
  data.resumption = c.derive(secrets.master, 'res master', c.transcript());
  c.secrets = data;
  c.setTraffic(true, data.server); c.setTraffic(false, data.client);
  c.tickets = 0;
  c.session = c.resumed ? c.session : new Session({ version: 0x304, suite: c.suite, secret: kNone, group: c.group?.id, peer: c.peer[0]?.raw, verify: c.verify?.number ?? 0, hostname: c.wantName, context: kNone, alpn: c.alpn });
  c.log = undefined;
}
const readList = (body, n = 2, bad = decodeError) => { const r = new Reader(body, bad), v = r.list(n); r.end(); return v; };
function takeAlpn(c, body) {
  c.alpn = undefined;
  if (body === undefined) return;
  const r = new Reader(body, badExtension), all = r.sub(2), name = all.vec(1, 1).latin1Slice();
  all.end(); r.end();
  for (let at = 0; at < c.alpnOffer.length; at += 1 + c.alpnOffer[at]) if (c.alpnOffer.subarray(at + 1, at + 1 + c.alpnOffer[at]).latin1Slice() === name) c.alpn = name;
  if (c.alpn === undefined) throw badExtension();
}
/** A resumed connection has the certificate, and what was thought of it, from the first one. */
function keepPeer(c, session) {
  c.peer = session.peer === undefined ? [] : peer.keptCert(session.peer);
  c.verify = session.verify === 0 ? undefined : require('internal/tls/verify').errorOf(session.verify);
}

// ---- up to TLS 1.2

const badRenegotiation = () => new SslError(kAlert.decodeError, 336, 'renegotiation encoding err');
/** The checks and state both sides share once it is known what is negotiated. */
function* finishOld(c, h, s, again) {
  const x = s.extensions, was = h.session;
  // without this, whoever is in between could put something of theirs before what we say (RFC 5746)
  const safe = x.get(X.renegotiation);
  if (x.get(X.serverName)?.length > 0) throw badExtension();
  if (x.has(X.points)) {
    const r = new Reader(x.get(X.points), badExtension), forms = r.vec(1);
    r.end();
    if (forms.length === 0) throw badLength();
    if (c.suite.kx.startsWith('ECDHE') && !forms.includes(0)) throw illegal(157, 'tls invalid ecpointformat list');
  }
  for (const id of [X.ticket, X.status]) if (x.get(id)?.length > 0) throw badExtension();
  if (safe === undefined) {
    if (again || !(c.options & 0x40004)) throw new SslError(kAlert.handshakeFailure, 338, 'unsafe legacy renegotiation disabled');
  } else {
    const r = new Reader(safe, badRenegotiation), data = r.vec(1), want = again ? Buffer.concat([c.renegotiation.client, c.renegotiation.server]) : kNone;
    r.end();
    if (data.length !== want.length || (want.length > 0 && !sys.cryptoEqual(data, want))) throw new SslError(kAlert.illegalParameter, 337, 'renegotiation mismatch');
  }
  for (const id of [X.etm, X.ems]) if (x.get(id)?.length > 0) throw badExtension();
  c.serverRandom = copyOf(s.random);
  c.group = undefined;
  const ems = x.has(X.ems), ticketComes = x.has(X.ticket), statusComes = x.has(X.status);
  c.etm = x.has(X.etm) && c.suite.enc === 'cbc';
  takeAlpn(c, x.get(X.alpn));
  c.resumed = goesOn(h, s);
  if (c.resumed) {
    if (was.version !== c.version || was.suite !== c.suite) throw illegal(197, 'old session cipher not returned');
    if (was.ems !== ems) throw new SslError(kAlert.handshakeFailure, 104, 'inconsistent extms');
    keepPeer(c, was);
    let session = was;
    const keys = c.makeKeys(was.secret);
    c.keylog('CLIENT_RANDOM', was.secret);
    if (ticketComes) session = yield* readTicket(c, was);
    yield* c.changeCipherSpec(keys.server);
    yield* theirFinished(c, was.secret, 'server finished');
    ourFinished(c, keys.client, was.secret, 'client finished');
    finishRenegotiation(c, safe !== undefined);
    c.session = session;
    if (session !== was) c.hooks.onsession?.(session);
    c.log = undefined;
    return;
  }
  const { kx, au } = c.suite;
  let m, stapled;
  // with a key shared before there is no certificate, and without any proof of who the server is neither
  const signed = au !== 'PSK' && au !== 'NULL';
  if (signed) {
    m = yield* c.next(kType.certificate);
    const certs = peer.readOldCertificate(m.body, kAlert.badCertificate);
    if (certs.length === 0) throw decodeError();
    // (in the middle of a connection, too: `secure` comes again then, and with it all checks of who that is)
    peer.takePeer(c, certs);
    const { kind } = certs[0].key;
    if (!schemes.kKinds[au].includes(kind) || (kind === 'rsa-pss' && (kx === 'RSA' || kx === 'RSAPSK'))) throw illegal(383, 'wrong certificate type');
    if (au === 'ECDSA' && !certs[0].mayUse(0x80)) throw new SslError(kAlert.handshakeFailure, 304, 'bad ecc cert');
    c.log.push(m.raw);
  } else c.peer = [];
  const exchange = kx === 'RSA' ? [] : [kType.serverKeyExchange], request = !signed ? [] : [kType.certificateRequest], needed = kx === 'DHE' || kx === 'ECDHE' || kx === 'DHEPSK' || kx === 'ECDHEPSK';
  const rest = needed ? [] : [...request, kType.serverHelloDone];
  m = yield* c.next(...(statusComes ? [kType.certificateStatus] : []), ...exchange, ...rest);
  if (m.type === kType.certificateStatus) { stapled = peer.readStatus(m.body); c.log.push(m.raw); m = yield* c.next(...exchange, ...rest); }
  if (c.wantStatus) c.hooks.onocsp?.(stapled ?? null);
  const k = {};
  if (m.type === kType.serverKeyExchange) { readExchange(c, h, m.body, k); c.log.push(m.raw); m = yield* c.next(...request, kType.serverHelloDone); }
  let asked;
  if (m.type === kType.certificateRequest) {
    const r = new Reader(m.body);
    asked = { types: [...r.vec(1, 1)], schemes: c.version >= 0x303 ? readList(vec(2, r.vec(2)), 2, () => new SslError(kAlert.internalError, 360, 'signature algorithms error')) : undefined };
    for (const names = r.sub(2); names.left > 0;) names.vec(2, 1);
    r.end();
    if (asked.schemes !== undefined) c.sharedSchemes = peer.shareSchemes(c, asked.schemes);
    c.log.push(m.raw);
    m = yield* c.next(kType.serverHelloDone);
  }
  if (m.body.length !== 0) throw decodeError();
  c.log.push(m.raw);

  let own;
  if (asked !== undefined) {
    const allowed = (id) => asked.types.includes(schemes.typeOf(id.key.kind));
    if (asked.schemes) own = peer.pickIdentity(c, peer.shareSchemes(c, asked.schemes), allowed);
    else for (const id of identitiesOf(c.identity).values()) if (id.key && id.cert && schemes.oldScheme(id.key) && allowed(id)) { own = { id, scheme: schemes.oldScheme(id.key) }; break; }
    c.sendMessage(kType.certificate, vec(3, ...(own ? peer.chainOf(c, own.id).map((x) => vec(3, x.raw)) : [])));
  }
  const { body, premaster } = clientExchange(c, k);
  c.sendMessage(kType.clientKeyExchange, body);
  const master = masterSecret(c, premaster, ems);
  if (own !== undefined) { const sig = vec(2, schemes.sign(own.scheme, own.id.key, Buffer.concat(c.log))); c.sendMessage(kType.certificateVerify, c.version >= 0x303 ? Buffer.concat([u16(own.scheme.id), sig]) : sig); }
  const keys = c.makeKeys(master);
  ourFinished(c, keys.client, master, 'client finished');
  let session = new Session({ version: c.version, suite: c.suite, id: copyOf(s.id), secret: master, peer: c.peer[0]?.raw, verify: c.verify?.number ?? 0, hostname: c.wantName, ems, alpn: c.alpn, group: c.group?.id });
  if (ticketComes) session = yield* readTicket(c, session);
  yield* c.changeCipherSpec(keys.server);
  yield* theirFinished(c, master, 'server finished');
  finishRenegotiation(c, safe !== undefined);
  c.session = session;
  if (session.id.length > 0) c.hooks.onsession?.(session);
  c.log = undefined;
}
function finishRenegotiation(c, safe) { c.renegotiation = safe ? { client: c.isServer ? c.peerFinished : c.finished, server: c.isServer ? c.finished : c.peerFinished } : undefined; }
function* readTicket(c, session) {
  const m = yield* c.next(kType.newSessionTicket), r = new Reader(m.body), lifetime = r.uint(4), ticket = r.vec(2);
  r.end();
  c.log.push(m.raw);
  if (ticket.length === 0) return session;
  return new Session({ ...session, ticket: copyOf(ticket), id: digest(4, ticket), lifetime, time: Math.floor(Date.now() / 1000) });
}
/** The parameters a server signed, or for a key shared before, its hint. */
function readExchange(c, h, body, k) {
  const { kx, au } = c.suite, r = new Reader(body);
  if (kx.endsWith('PSK')) { const hint = r.vec(2); if (hint.length > 256) throw new SslError(kAlert.handshakeFailure, 146, 'data length too long'); k.hint = hint.toString(); }
  const at = r.at;
  if (kx.startsWith('ECDHE')) {
    r.bad = tooShort;
    const kind = r.uint(1), id = r.uint(2);
    r.bad = decodeError;
    if (kind === 3) k.group = h.groups.find((g) => g.id === id && !g.new);
    if (k.group === undefined) throw illegal(378, 'wrong curve');
    k.theirs = k.group.parse(Buffer.from(r.vec(1)), true);
  } else if (kx.startsWith('DHE')) {
    [k.p, k.g, k.y] = [r.vec(2, 1), r.vec(2, 1), r.vec(2, 1)].map((b) => trim(Buffer.from(b)));
    const bits = bitLength(k.p);
    if (!(k.p[k.p.length - 1] & 1) || bits > 10000 || k.g.length > k.p.length || (k.g.length === 1 && k.g[0] < 2)) throw illegal(102, 'bad dh value');
    if (bits < [512, 1024, 2048, 3072, 7680, 15360][c.context.level]) throw new SslError(kAlert.handshakeFailure, 394, 'dh key too small');
    c.group = { name: undefined, bits, field: true };
  }
  if (au === 'PSK' || au === 'NULL' || kx === 'RSAPSK') { r.end(); return; }
  const params = body.subarray(at, r.at);
  peer.checkSignature(c, r, Buffer.concat([c.clientRandom, c.serverRandom, params]), tooShort);
}
/** What the client says about the key, and the premaster secret both now have. */
function clientExchange(c, k) {
  const { kx } = c.suite, parts = [];
  let psk, other;
  if (kx.endsWith('PSK')) {
    const r = c.hooks.onpskclient?.(k.hint ?? null, 512, 256);
    if (r === undefined) throw new SslError(kAlert.handshakeFailure, 223, 'psk identity not found');
    psk = Buffer.from(r.psk);
    parts.push(vec(2, Buffer.from(r.identity)));
  }
  if (kx === 'RSA' || kx === 'RSAPSK') {
    other = random(48);
    // the version that was asked for: the server checks it
    u16(Math.min(c.max, 0x303)).copy(other);
    parts.push(vec(2, encrypt(c.peer[0].key, other, { padding: 1 })));
  } else if (k.group) {
    const { share, finish } = k.group.generate();
    other = finish(k.theirs);
    c.group = k.group;
    parts.push(vec(1, share));
  } else if (k.p) {
    const { share, finish } = groups.dhPair(k.p, k.g, undefined);
    other = trim(finish(k.y));
    parts.push(vec(2, share));
  }
  return { body: Buffer.concat(parts), premaster: psk === undefined ? other : joinPsk(other, psk) };
}
const joinPsk = (other, psk) => Buffer.concat([vec(2, other ?? kZeros(psk.length)), vec(2, psk)]);
/** With the hash of the handshake in it, no two connections can be made to have the same (RFC 7627). */
function masterSecret(c, premaster, ems) {
  const master = ems ? c.prf(premaster, 'extended master secret', c.transcript(), 48) : c.prf(premaster, 'master secret', Buffer.concat([c.clientRandom, c.serverRandom]), 48);
  premaster.fill(0);
  c.keylog('CLIENT_RANDOM', master);
  return master;
}
function ourFinished(c, keys, master, label) {
  c.send(kCcs, u8(1));
  c.setKeys(false, keys);
  c.finished = c.prf(master, label, c.transcript(), 12);
  c.sendMessage(kType.finished, c.finished);
}
function* theirFinished(c, master, label) {
  const m = yield* c.next(kType.finished);
  c.changed = false;
  peer.checkFinished(c, m.body, c.prf(master, label, c.transcript(), 12));
  c.peerFinished = copyOf(m.body);
  c.log.push(m.raw);
}
module.exports = { clientFlow, X, kPoints, badRenegotiation, kRetry, kDowngrade, binder, handshakeSecrets, dataSecrets, readList, keepPeer, finishRenegotiation, masterSecret, joinPsk, ourFinished, theirFinished };
