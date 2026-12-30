'use strict';
// Sessions that can be resumed: written as OpenSSL writes them, and sealed into the tickets a server gives out.
const { copyOf } = require('internal/crypto/util');
const { readDer, seq, int, octets, ctx } = require('internal/crypto/der');
const { hmacDigest } = require('internal/crypto/hash');
const { random } = require('internal/crypto/keydata');
const { byId } = require('internal/tls/ciphers');

/** version, suite, id, secret (the master secret, or in TLS 1.3 the key resumption starts from), time and timeout in seconds, peer (the DER of a certificate), context, verify
 *  (number of the verification error), hostname, lifetime and ticket (from a server), ems (extended master secret), ageAdd, alpn, group (the number of what the keys were
 *  agreed on with). On a client of TLS 1.3 the secret is empty until a ticket comes. */
class Session {
  constructor(parts) { this.time = Math.floor(Date.now() / 1000); this.timeout = 7200; this.verify = 0; this.id = Buffer.alloc(0); this.context = Buffer.alloc(0); Object.assign(this, parts); }
  get expired() { const age = Math.floor(Date.now() / 1000) - this.time; return age < 0 || age >= this.timeout; }

  encode() {
    const { suite: { id } } = this, some = (n, v) => (v === undefined ? [] : [ctx(n, v)]), text = (n, v) => (v ? [ctx(n, octets(Buffer.from(v)))] : []);
    return seq(int(1), int(this.version), octets(Buffer.from([id >> 8, id & 255])), octets(this.id), octets(this.secret), ctx(1, int(this.time)), ctx(2, int(this.timeout)), ...some(3, this.peer), ctx(4, octets(this.context)),
      ...(this.verify ? [ctx(5, int(this.verify))] : []), ...text(6, this.hostname), ...(this.lifetime ? [ctx(9, int(this.lifetime))] : []), ...(this.ticket ? [ctx(10, octets(this.ticket))] : []), ...(this.ems ? [ctx(13, int(1))] : []),
      ...(this.ageAdd ? [ctx(14, int(this.ageAdd))] : []), ...text(16, this.alpn), ...some(19, this.group === undefined ? undefined : int(this.group)));
  }
  /** Undefined for anything that is not a session of a version and suite known here. `open`: also for one without a secret, with which nothing can be resumed. */
  static decode(bytes, open = false) {
    try {
      const all = readDer(bytes), [one, version, cipher, id, secret, ...more] = all.seq(5, Infinity), r = { version: version.num(), id: copyOf(id.octets()), secret: copyOf(secret.octets()) };
      if (all.raw.length !== bytes.length || one.num() !== 1 || cipher.octets().length !== 2 || r.id.length > 32) return undefined;
      r.suite = byId.get(cipher.octets().readUInt16BE(0));
      if (r.suite === undefined || r.version < r.suite.min || (r.version === 0x304) !== (r.suite.min === 0x304) || r.version < 0x301 || r.version > 0x304) return undefined;
      if (r.version < 0x304 ? r.secret.length !== 48 : (r.secret.length === 0 && !open) || r.secret.length > 512) return undefined;
      const at = { __proto__: null };
      for (const x of more) { if (at[x.tag & 31] !== undefined || (x.tag & 0xe0) !== 0xa0) return undefined; at[x.tag & 31] = x.kids[0]; }
      r.time = at[1].num(); r.timeout = at[2].num();
      if (at[3]) r.peer = copyOf(at[3].raw);
      if (at[4]) r.context = copyOf(at[4].octets());
      if (at[5]) r.verify = at[5].num();
      if (at[6]) r.hostname = at[6].octets().toString();
      if (at[9]) r.lifetime = at[9].num();
      if (at[10]) r.ticket = copyOf(at[10].octets());
      r.ems = at[13] !== undefined && (at[13].num() & 1) === 1;
      if (at[14]) r.ageAdd = at[14].num();
      if (at[16]) r.alpn = at[16].octets().latin1Slice();
      if (at[19]) r.group = at[19].num();
      return new Session(r);
    } catch { return undefined; }
  }
}

// ---- tickets: name of the key (16), vector (16), the session under AES-128-CBC, and an HMAC over all of it

const cbc = (encrypt, key, iv, data) => { const c = new (require('internal/crypto/cipher')[encrypt ? 'Cipheriv' : 'Decipheriv'])('aes-128-cbc', key, iv); return Buffer.concat([c.update(data), c.final()]); };
/** `keys` are 48 bytes: name, HMAC key, encryption key. */
function sealTicket(keys, session, callback) {
  let name = keys.subarray(0, 16), mac = keys.subarray(16, 32), aes = keys.subarray(32), iv = random(16);
  if (callback !== undefined) {
    const r = callback(name, iv, true);
    if (!r || r[0] <= 0) return undefined;
    [, mac, aes, name = name, iv = iv] = r;
  }
  const body = Buffer.concat([name, iv, cbc(true, aes, iv, session.encode())]);
  return Buffer.concat([body, hmacDigest(4, mac, body)]);
}
/** The session in a ticket as { session, renew }; undefined when the ticket is not ours. */
function openTicket(keys, ticket, callback) {
  if (ticket.length < 80 || ticket.length % 16 !== 0) return undefined;
  const name = ticket.subarray(0, 16), iv = ticket.subarray(16, 32), body = ticket.subarray(0, -32);
  let mac = keys.subarray(16, 32), aes = keys.subarray(32), renew = false;
  if (callback !== undefined) {
    const r = callback(copyOf(name), copyOf(iv), false);
    if (!r || r[0] <= 0) return undefined;
    renew = r[0] === 2;
    [, mac, aes] = r;
  } else if (!name.equals(keys.subarray(0, 16))) return undefined;
  if (!sys.cryptoEqual(hmacDigest(4, mac, body), ticket.subarray(-32))) return undefined;
  let session;
  try { session = Session.decode(cbc(false, aes, iv, body.subarray(32))); } catch { return undefined; }
  return session === undefined ? undefined : { session, renew };
}
module.exports = { Session, sealTicket, openTicket };
