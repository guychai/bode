'use strict';
// The resolver behind `dns`: queries to name servers, and the system's lookups of names and
// addresses. It has the shape of Node's cares_wrap binding, which some tests replace parts of.
// Methods return 0 or an error, then call `req.oncomplete(err, ...)` once, later.
const loop = require('internal/loop');
const { isIP } = require('internal/net');
const { randomBelow } = require('internal/util');
const { inetAddr, connectTo, StreamHandle } = require('internal/stream_handle');
const { UdpHandle } = require('internal/udp_handle');
const { types, writeQuery, readHeader, readAnswers } = require('internal/dns/packet');
const { hosts, allOfHosts, resolvConf, serviceName } = require('internal/dns/config');

const EINVAL = -22, EAI_ADDRFAMILY = -3000, ECONNREFUSED = -111, EAI_AGAIN = -3001, EAI_NONAME = -3008;
const AI_V4MAPPED = 8, AI_ALL = 16, AI_ADDRCONFIG = 32;
const DNS_ORDER_VERBATIM = 0, DNS_ORDER_IPV4_FIRST = 1, DNS_ORDER_IPV6_FIRST = 2;
const DNS_ESETSRVPENDING = -1000;
const kDefaultTimeout = 2000;
const rcodes = { 1: 'EFORMERR', 2: 'ESERVFAIL', 3: 'ENOTFOUND', 4: 'ENOTIMP', 5: 'EREFUSED' };
/** Another server may know better after these. */
const kTryNext = new Set(['ESERVFAIL', 'ENOTIMP', 'EREFUSED', 'ECONNREFUSED']);

const denied = (host) => {
  const permission = require('internal/process/permission');
  return !permission.allows('net', host) && !permission.audit;
};
/** Names on the wire are ASCII. */
const ascii = (name) => (/[^\x00-\x7f]/.test(name) ? require('internal/idna').toASCII(name) || name : name);

/** A request of `req` that is under way; returns how to complete it. */
function begin(type, req) {
  const finish = loop.startRequest(type, req);
  let done = false;
  return (...results) => {
    if (done) return;
    done = true;
    finish(() => req.oncomplete(...results));
  };
}

/** The sockets of one lookup, one for each server: all its questions go through them, as in the C library. (Those of a resolver have one each, as in c-ares.) */
class Sockets {
  #lines = [];
  /** What stands in for a socket of its own: `heard` gets what a UdpHandle would call with, answers to other questions included. */
  join(index, open, heard) {
    let line = this.#lines[index];
    if (line === undefined) {
      const users = new Set();
      const tell = (err, handle, bytes) => { if (err < 0) this.#drop(index); for (const user of [...users]) user(err, handle, bytes); };
      line = { users, tell, handle: open(tell) };
      if (line.handle === undefined) return undefined;
      this.#lines[index] = line;
    }
    line.users.add(heard);
    return {
      // the error for an earlier question can be what sending the next one gives: then nobody hears of it otherwise
      send(...args) { const r = line.handle.send(...args); if (r < 0) { line.users.delete(heard); line.tell(r); } return r; },
      close() { line.users.delete(heard); },
    };
  }
  #drop(index) { this.#lines[index]?.handle.close(); this.#lines[index] = undefined; }
  close() { for (const i of this.#lines.keys()) this.#drop(i); }
}

/** One question on its way through the servers of a channel. */
class Query {
  #channel; #name; #type; #packet; #id; #done; #servers; #timer;
  #turn = 0;
  #overTcp = false; // since an answer had no room in a datagram
  #sockets = [];
  #lastError = 'ETIMEOUT';
  /** `done(code, records)` */
  constructor(channel, name, type, done) {
    this.#channel = channel; this.#name = name; this.#type = type; this.#done = done;
    this.#id = randomBelow(65536);
    this.#packet = writeQuery(this.#id, name, type);
    this.#servers = channel.servers;
    channel.queries.add(this);
  }
  start() {
    if (this.#packet === undefined) this.finish('EBADNAME');
    else if (/\.onion\.?$/i.test(this.#name)) this.finish('ENOTFOUND'); // not for name servers (RFC 7686)
    else if (this.#servers.length === 0) this.finish('UNKNOWN_ARES_ERROR');
    else this.#ask();
  }
  finish(code, records) {
    if (!this.#channel.queries.delete(this)) return;
    clearTimeout(this.#timer);
    for (const socket of this.#sockets) socket?.close();
    this.#done(code, records);
  }
  #ask() {
    const { tries, timeout, maxTimeout } = this.#channel;
    const count = this.#servers.length;
    if (this.#turn >= tries * count) { this.finish(this.#lastError); return; }
    const index = this.#turn % count, round = Math.floor(this.#turn / count);
    this.#turn++;
    let wait = timeout * 2 ** Math.min(round, 20);
    if (maxTimeout > 0) wait = Math.min(wait, maxTimeout);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => { this.#lastError = 'ETIMEOUT'; this.#ask(); }, Math.min(wait, 0x7fffffff));
    if (this.#overTcp) { this.#askOverTcp(index); return; }
    const [ip, port] = this.#servers[index];
    let socket = this.#sockets[index];
    if (socket === undefined) {
      const family = isIP(ip), local = this.#channel.local[family], { sockets } = this.#channel;
      const heard = (err, handle, bytes) => {
        if (err >= 0) this.#answer(bytes, index);
        else this.#failed(err === ECONNREFUSED ? 'ECONNREFUSED' : 'ETIMEOUT', index);
      };
      const open = (heard) => {
        const handle = new UdpHandle(family, heard);
        handle.poll = true;
        if (((local ? handle.bind(local, 0, 0) : 0) || handle.connect(ip, port)) !== 0) { handle.close(); return undefined; }
        handle.start();
        return handle;
      };
      socket = this.#sockets[index] = sockets === undefined ? open(heard) : sockets.join(index, open, heard);
      if (socket === undefined) { this.#failed('ECONNREFUSED', index); return; }
    }
    const sent = socket.send(this.#packet, undefined, 0);
    if (sent < 0) this.#failed('ECONNREFUSED', index);
  }
  /** The server answered with an error or not at all: on to the next one, unless that is another's turn already. */
  #failed(code, index) {
    this.#sockets[index]?.close();
    this.#sockets[index] = undefined;
    if ((this.#turn - 1) % this.#servers.length !== index) return;
    this.#lastError = code;
    this.#ask();
  }
  #answer(bytes, index) {
    // (what came through the socket of a lookup can be the answer to another question of it)
    if (!this.#overTcp && (bytes.length < 2 || ((bytes[0] << 8) | bytes[1]) !== this.#id)) return;
    const header = readHeader(bytes);
    if (header === undefined && this.#overTcp) { this.finish('EBADRESP'); return; } // a datagram may be from anybody
    if (header === undefined || !header.response || header.id !== this.#id) return;
    if (header.questions > 1 || (header.questions === 0 && header.rcode === 0)) { this.finish('EBADRESP'); return; }
    if (header.questions === 1 && (header.type !== types[this.#type] || header.klass !== 1 || header.name.toLowerCase() !== readHeader(this.#packet).name.toLowerCase())) return;
    if (header.truncated && !this.#overTcp) { this.#overTcp = true; this.#askOverTcp(index); return; }
    const code = header.rcode === 0 ? undefined : rcodes[header.rcode] ?? 'EBADRESP';
    if (code === undefined) {
      const records = readAnswers(bytes, header);
      if (records === undefined) this.finish('EBADRESP');
      else this.finish(records.length === 0 ? 'ENODATA' : undefined, records);
    } else if (kTryNext.has(code)) this.#failed(code, index);
    else this.finish(code);
  }
  #askOverTcp(index) {
    this.#sockets[index]?.close();
    const [ip, port] = this.#servers[index], family = isIP(ip);
    const socket = new StreamHandle(-1, 'tcp'), local = this.#channel.local[family];
    this.#sockets[index] = socket;
    socket.poll = true; // what c-ares has in Node
    let received = Buffer.alloc(0);
    socket.onread = (n, chunk) => {
      if (n < 0) { this.#failed('ECONNREFUSED', index); return; }
      received = Buffer.concat([received, chunk]);
      // one that is not for this question may come first
      while (!socket.closed && received.length >= 2) {
        const end = 2 + received.readUInt16BE(0);
        if (received.length < end) return;
        const message = received.subarray(2, end);
        received = received.subarray(end);
        if (message.length > 0) this.#answer(message, index);
      }
    };
    const err = connectTo(socket, inetAddr(ip, port, family), family, (status) => {
      if (socket.closed) return;
      if (status !== 0) { this.#failed('ECONNREFUSED', index); return; }
      const size = Buffer.alloc(2);
      size.writeUInt16BE(this.#packet.length);
      socket.write(Buffer.concat([size, this.#packet]), () => {});
      socket.readStart();
    }, local && inetAddr(local, 0, family));
    if (err !== 0) this.#failed('ECONNREFUSED', index);
  }
}

const valuesOf = (records, type) => records.filter((r) => r.type === types[type]).map((r) => r.value);
const nameOf = new Map(Object.entries(types).map(([name, number]) => [number, name]));
/** Each type's records, in the order Node gives them. */
const anyOrder = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'SRV', 'PTR', 'NAPTR', 'SOA', 'TLSA', 'CAA'].map((name) => types[name]);
function anyRecord({ type, ttl, value }) {
  const name = nameOf.get(type);
  if (name === 'A' || name === 'AAAA') return { address: value, ttl, type: name };
  if (name === 'TXT') return { entries: value, type: name };
  return typeof value === 'string' ? { value, type: name } : { ...value, type: name };
}

let era = 0; // counts the processes a snapshot went through: each has its own /etc/resolv.conf
class ChannelWrap {
  #servers; // [ip, port], or undefined for those of the system
  #system; #era;
  constructor(timeout, tries, maxTimeout) {
    this.timeout = timeout > 0 ? timeout : kDefaultTimeout;
    this.tries = tries;
    this.maxTimeout = maxTimeout;
    this.queries = new Set();
    this.sockets = undefined; // each question has its own
    this.local = { 4: undefined, 6: undefined };
  }
  get servers() {
    if (this.#servers !== undefined) return this.#servers;
    if (this.#era !== era) { this.#system = resolvConf().servers; this.#era = era; }
    return this.#system;
  }
  getServers() { return this.servers.map(([ip, port]) => [ip, port]); }
  /** `list` has [family, ip, port] entries. */
  setServers(list) {
    if (this.queries.size > 0) return DNS_ESETSRVPENDING;
    const seen = new Set();
    this.#servers = list.map(([, ip, port]) => [ip, port]).filter(([ip, port]) => { const key = `${ip} ${port}`; return !seen.has(key) && seen.add(key); });
    return 0;
  }
  setLocalAddress(first, second) {
    const local = { 4: undefined, 6: undefined };
    for (const ip of second === undefined ? [first] : [first, second]) {
      const family = isIP(ip);
      if (family === 0) throw Object.assign(new TypeError('Invalid IP address.'), { code: 'ERR_INVALID_ARG_VALUE' });
      if (local[family] !== undefined) throw Object.assign(new TypeError(`Cannot specify two IPv${family} addresses.`), { code: 'ERR_INVALID_ARG_VALUE' });
      local[family] = ip;
    }
    this.local = local;
  }
  cancel() { for (const query of [...this.queries]) query.finish('ECANCELLED'); }
  /** Asks for records of `name`; `done(code, records)` may be called before this returns. */
  ask(name, type, done) { new Query(this, name, type, done).start(); }

  #query(req, name, type, convert) {
    const complete = begin('QUERYWRAP', req);
    if (denied(name)) { complete('ERR_ACCESS_DENIED'); return 0; }
    this.ask(ascii(name), type, (code, records) => {
      if (code !== undefined) { complete(code); return; }
      const results = convert(records);
      if (results === undefined || results[0].length === 0) complete('ENODATA');
      else complete(null, ...results);
    });
    return 0;
  }
  #queryAddresses(req, name, type) {
    return this.#query(req, name, type, (records) => {
      const found = records.filter((r) => r.type === types[type]);
      // an address is not good for longer than the alias that led to it
      const limit = Math.min(...records.filter((r) => r.type === types.CNAME).map((r) => r.ttl));
      return [found.map((r) => r.value), found.map((r) => Math.min(r.ttl, limit))];
    });
  }
  queryA(req, name) { return this.#queryAddresses(req, name, 'A'); }
  queryAaaa(req, name) { return this.#queryAddresses(req, name, 'AAAA'); }
  queryAny(req, name) {
    return this.#query(req, name, 'ANY', (records) => [anyOrder.flatMap((type) => records.filter((r) => r.type === type).map(anyRecord))]);
  }
  querySoa(req, name) {
    return this.#query(req, name, 'SOA', (records) => { const [soa] = valuesOf(records, 'SOA'); return soa && [soa]; });
  }
  getHostByAddr(req, address) {
    if (isIP(address) === 0) return EINVAL;
    const complete = begin('QUERYWRAP', req);
    if (denied(address)) { complete('ERR_ACCESS_DENIED'); return 0; }
    // Whatever the servers say, c-ares looks into the hosts file at last, and then finds nothing.
    this.namesOf(address, (code, names) => { if (code !== undefined) complete(code === 'ECANCELLED' ? code : 'ENOTFOUND'); else complete(null, names); });
    return 0;
  }
  /** The names of an address, from the hosts file or else from its PTR records. */
  namesOf(address, done) {
    const family = isIP(address), key = String(inetAddr(address, 0, family));
    const known = hosts().filter(([ip]) => isIP(ip) === family && String(inetAddr(ip, 0, family)) === key).flatMap(([, ...names]) => names);
    if (known.length > 0) { done(undefined, [...new Set(known)]); return; }
    this.ask(reverseName(address, family), 'PTR', (code, records) => {
      const names = code === undefined ? valuesOf(records, 'PTR') : [];
      if (code === undefined && names.length === 0) done('ENODATA'); else done(code, names);
    });
  }
  static {
    for (const type of ['CAA', 'CNAME', 'MX', 'NS', 'TLSA', 'TXT', 'SRV', 'PTR', 'NAPTR']) {
      const tagged = type === 'CAA' || type === 'MX' || type === 'SRV'; // these say their type even when asked for by it
      const convert = (records) => [valuesOf(records, type).map((value) => (tagged ? { ...value, type } : value))];
      this.prototype[`query${type[0]}${type.slice(1).toLowerCase()}`] = function(req, name) { return this.#query(req, name, type, convert); };
    }
  }
}
function reverseName(address, family) {
  const raw = inetAddr(address, 0, family);
  if (family === 4) return `${raw.slice(4, 8).reverse().join('.')}.in-addr.arpa`;
  return `${[...raw.subarray(8, 24)].reverse().map((b) => `${(b & 15).toString(16)}.${(b >> 4).toString(16)}`).join('.')}.ip6.arpa`;
}

// ---- lookups as the system does them

/** Whether packets could be sent to an address. */
function reachable(ip, family) {
  const probe = new UdpHandle(family);
  const r = probe.connect(ip, 9);
  probe.close();
  return r === 0;
}
/** Usable addresses first, those of IPv6 before the others (RFC 6724 in short). */
function sorted(addresses) {
  if (addresses.length < 2) return addresses;
  const rank = new Map();
  for (const ip of addresses) { const family = isIP(ip); rank.set(ip, (reachable(ip, family) ? 0 : 2) + (family === 6 ? 0 : 1)); }
  return addresses.toSorted((a, b) => rank.get(a) - rank.get(b));
}
/** Address families that an interface other than the loopback has. */
function configuredFamilies() {
  const found = new Set();
  for (const line of sys.netAddresses()) { const [, internal, family] = line.split(' '); if (internal !== '1') found.add(family === '10' ? 6 : 4); }
  return found;
}
/** Finds addresses of `families`: `done(code, addresses)`. `each`: families are asked for one by one. */
function findAddresses(name, families, each, done) {
  const wanted = (ip) => families.includes(isIP(ip));
  const bare = name.replace(/\.$/, '').toLowerCase();
  let known = hosts().filter(([, ...names]) => names.some((n) => n.toLowerCase() === bare)).map(([ip]) => ip);
  // as in the C library: the loopback address of IPv6 serves as that of IPv4, too
  if (!families.includes(6)) known = known.map((ip) => (ip === '::1' ? '127.0.0.1' : ip));
  if (known.length > 1 && !allOfHosts()) known = each ? families.flatMap((f) => known.find((ip) => isIP(ip) === f) ?? []) : [known.find(wanted) ?? known[0]];
  if (known.length === 0 && (bare === 'localhost' || bare.endsWith('.localhost'))) known = ['::1', '127.0.0.1'];
  // A turn later: Node asks in its thread pool, so what waits already, such as an immediate, goes first.
  if (known.some(wanted)) { loop.queuePending(done, undefined, [...new Set(known.filter(wanted))]); return; }
  const { servers, search, ndots, timeout, attempts } = resolvConf();
  const suffixed = search.map((domain) => `${bare}.${domain}`), dots = bare.split('.').length - 1;
  const names = name.endsWith('.') ? [bare] : dots >= ndots ? [bare, ...suffixed] : [...suffixed, bare];
  const channel = new ChannelWrap(timeout, attempts, 0);
  channel.setServers(servers.map(([ip, port]) => [isIP(ip), ip, port]));
  channel.sockets = new Sockets();
  const end = (...results) => { channel.sockets.close(); done(...results); };
  let temporary = false;
  const tryNext = () => {
    if (names.length === 0) { end(temporary ? EAI_AGAIN : EAI_NONAME); return; }
    const next = names.shift(), found = {};
    let left = families.length;
    for (const family of families) {
      const type = family === 4 ? 'A' : 'AAAA';
      channel.ask(next, type, (code, records) => {
        found[family] = code === undefined ? valuesOf(records, type) : [];
        if (code !== undefined && !['ENOTFOUND', 'ENODATA', 'EBADNAME'].includes(code)) temporary = true;
        if (--left > 0) return;
        const all = families.flatMap((f) => found[f]);
        if (all.length > 0) end(undefined, all); else tryNext();
      });
    }
  };
  tryNext();
}

/** The address that a text such as `127.1`, `0x7f.1` or `2130706433` stands for in the C library, or undefined. */
function oldAddress(text) {
  const parts = text.split('.');
  if (parts.length > 4 || !parts.every((p) => /^(?:0x[\da-f]+|0[0-7]*|[1-9]\d*)$/i.test(p))) return undefined;
  const numbers = parts.map((p) => Number(/^0[0-7]/.test(p) ? `0o${p}` : p)), last = numbers.pop();
  if (numbers.some((n) => n > 255) || last >= 256 ** (4 - numbers.length)) return undefined;
  const n = numbers.reduce((sum, part, i) => sum + part * 256 ** (3 - i), last);
  return [24, 16, 8, 0].map((bits) => (n >>> bits) & 255).join('.');
}

function getaddrinfo(req, hostname, family, hints, order) {
  if (ascii(hostname).length > 255) return EINVAL;
  const complete = begin('GETADDRINFOREQWRAP', req);
  if (denied(hostname)) { complete('ERR_ACCESS_DENIED'); return 0; }
  const mapped = family === 6 && (hints & AI_V4MAPPED) !== 0;
  let families = family === 0 || mapped ? [6, 4] : [family];
  if (hints & AI_ADDRCONFIG) {
    const has = configuredFamilies();
    // (a machine with nothing but a loopback has all or none: whoever leaves the family open still gets an answer)
    if (family !== 0) { if (!has.has(family)) families = []; } else if (has.size > 0) families = families.filter((f) => has.has(f));
  }
  if (families.length === 0) { complete(EAI_NONAME); return 0; }
  const old = oldAddress(hostname);
  if (old !== undefined) {
    if (family !== 6) complete(null, [old]); else if (mapped) complete(null, [`::ffff:${old}`]); else complete(EAI_ADDRFAMILY);
    return 0;
  }
  findAddresses(ascii(hostname), families, mapped, (code, found) => {
    if (code !== undefined) { complete(code); return; }
    let list = sorted(found);
    if (mapped) {
      const v6 = list.filter((ip) => isIP(ip) === 6);
      list = v6.length > 0 && !(hints & AI_ALL) ? v6 : [...v6, ...list.filter((ip) => isIP(ip) === 4).map((ip) => `::ffff:${ip}`)];
    }
    if (order !== DNS_ORDER_VERBATIM) {
      const first = order === DNS_ORDER_IPV4_FIRST ? 4 : 6;
      list = [...list.filter((ip) => isIP(ip) === first), ...list.filter((ip) => isIP(ip) !== first)];
    }
    complete(null, list);
  });
  return 0;
}

function getnameinfo(req, address, port) {
  const complete = begin('GETNAMEINFOREQWRAP', req);
  if (denied(address)) { complete('ERR_ACCESS_DENIED'); return 0; }
  const { timeout, attempts } = resolvConf();
  new ChannelWrap(timeout, attempts, 0).namesOf(address, (code, names) => {
    if (code === undefined) complete(null, names[0], serviceName(port));
    else complete(code === 'ENOTFOUND' || code === 'ENODATA' ? EAI_NONAME : EAI_AGAIN);
  });
  return 0;
}

const strerror = (code) => (code === DNS_ESETSRVPENDING ? 'There are pending queries.' : `${code}`);

/** An address as it is written after normalization; undefined for what is none. */
function canonicalizeIP(text) {
  const kind = isIP(text);
  if (kind !== 6) return kind === 4 ? text : undefined;
  const { inetAddr, formatV6 } = require('internal/stream_handle');
  return formatV6(inetAddr(text, 0, 6).subarray(8, 24));
}

module.exports = {
  canonicalizeIP, ChannelWrap, getaddrinfo, getnameinfo, strerror,
  QueryReqWrap: class QueryReqWrap {}, GetAddrInfoReqWrap: class GetAddrInfoReqWrap {}, GetNameInfoReqWrap: class GetNameInfoReqWrap {},
  AI_ADDRCONFIG, AI_ALL, AI_V4MAPPED, DNS_ORDER_VERBATIM, DNS_ORDER_IPV4_FIRST, DNS_ORDER_IPV6_FIRST,
};
