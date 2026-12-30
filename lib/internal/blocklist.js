'use strict';
const { inspect } = require('internal/inspect');
const { isIP } = require('internal/net');
const { address: decode, inetAddr } = require('internal/stream_handle');
const { codes: { ERR_INVALID_ADDRESS, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateInt32, validateObject, validatePort, validateString, validateUint32 } = require('internal/validators');

const { markTransferMode, kClone, kDeserialize } = require('internal/worker/js_transferable');

/** An address as libuv reads it: up to a NUL, and without the zone. Nothing for what is none of `family`. */
function plainAddress(address, family) {
  const plain = address.replace(family === 'ipv4' ? /\0[^]*/ : /[\0%][^]*/, '');
  return isIP(plain) === (family === 'ipv4' ? 4 : 6) ? plain : undefined;
}

const kAddress = Symbol('address');
class SocketAddress {
  #address; #family; #port; #flowlabel;
  static isSocketAddress(value) { return value !== null && typeof value === 'object' && kAddress in value; }
  constructor(options = {}) {
    validateObject(options, 'options');
    let { family = 'ipv4' } = options;
    const { address = family === 'ipv4' ? '127.0.0.1' : '::', port = 0, flowlabel = 0 } = options;
    if (typeof family?.toLowerCase === 'function') family = family.toLowerCase();
    if (family !== 'ipv4' && family !== 'ipv6') throw new ERR_INVALID_ARG_VALUE('options.family', options.family);
    validateString(address, 'options.address');
    validatePort(port, 'options.port');
    validateUint32(flowlabel, 'options.flowlabel', false);
    const plain = plainAddress(address, family), kind = family === 'ipv4' ? 4 : 6;
    if (plain === undefined) throw new ERR_INVALID_ADDRESS();
    markTransferMode(this, true, false);
    this.#address = decode(inetAddr(plain, 0, kind).buffer).address;
    this.#family = family;
    this.#port = port | 0;
    this.#flowlabel = flowlabel;
    Object.defineProperty(this, kAddress, { __proto__: null, value: true, enumerable: false });
  }
  get address() { return this.#address; }
  get port() { return this.#port; }
  get family() { return this.#family; }
  get flowlabel() { return this.#family === 'ipv6' ? this.#flowlabel : 0; }
  toJSON() { return { address: this.address, port: this.port, family: this.family, flowlabel: this.flowlabel }; }
  [inspect.custom](depth, options) {
    if (depth < 0) return require('internal/util').tooDeep(this, options);
    return `SocketAddress ${inspect(this.toJSON(), { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
  }
  [kClone]() { return { data: this.toJSON(), deserializeInfo: 'internal/blocklist:SocketAddress' }; }
  [kDeserialize]({ address, port, family, flowlabel }) { this.#address = address; this.#port = port; this.#family = family; this.#flowlabel = flowlabel; }
  static parse(input) {
    validateString(input, 'input');
    try {
      // Node reads it as `http:`, where port 80 counts as none; `https:` tells it apart
      const { hostname, port: given } = new URL(`http://${input}`), port = given === '' ? Number(new URL(`https://${input}`).port) : Number(given);
      return hostname.startsWith('[') ? new SocketAddress({ address: hostname.slice(1, -1), port, family: 'ipv6' }) : new SocketAddress({ address: hostname, port });
    } catch { return undefined; }
  }
}

/** An address as a number of 128 bits; those of IPv4 are the same as the IPv6 addresses that stand for them (::ffff:0:0/96). */
function numeric(address, family) {
  const raw = inetAddr(address, 0, family === 'ipv6' ? 6 : 4);
  return family === 'ipv6' ? BigInt(`0x${raw.subarray(8, 24).toHex()}`) : MAPPED | BigInt(`0x${raw.subarray(4, 8).toHex()}`);
}
const MAPPED = 0xffff00000000n;
const isMapped = (n) => n >> 32n === 0xffffn;
const label = (family) => (family === 'ipv4' ? 'IPv4' : 'IPv6');
function toAddress(address, family, name) {
  if (SocketAddress.isSocketAddress(address)) return address;
  validateString(address, name);
  validateString(family, 'family');
  return new SocketAddress({ address, family });
}

function parseCIDR(cidr) {
  validateString(cidr, 'cidr');
  const slash = cidr.lastIndexOf('/');
  if (slash === -1) throw new ERR_INVALID_ARG_VALUE('cidr', cidr, 'must contain a prefix length (e.g. "10.0.0.0/8")');
  const address = cidr.slice(0, slash), text = cidr.slice(slash + 1);
  const prefix = Number.parseInt(text, 10);
  if (`${prefix}` !== text) throw new ERR_INVALID_ARG_VALUE('cidr', cidr, 'prefix length must be a valid integer');
  return [address, prefix, address.includes(':') ? 'ipv6' : 'ipv4'];
}

// Copies made with postMessage() or structuredClone() share their rules within a thread. Another
// thread gets the rules as they are then.
const kHandle = Symbol('kHandle');
const shared = new Map(), forget = new FinalizationRegistry((id) => { if (shared.get(id)?.deref() === undefined) shared.delete(id); });
let lastId = 0;

/** Addresses by their number, and the subnets and ranges, each from `lo` to `hi`, the newest first. */
const none = () => ({ addresses: new Map(), subnets: [], ranges: [] });
class BlockList {
  constructor() { this[kHandle] = { ...none(), id: undefined }; markTransferMode(this, true, false); }
  static PRIVATE_RANGES = Object.freeze([
    '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', // RFC 1918
    '127.0.0.0/8', '::1/128', '169.254.0.0/16', 'fe80::/10', // loopback, link-local
    'fc00::/7', // unique local
  ]);
  static isBlockList(value) { return value !== null && typeof value === 'object' && kHandle in value; }
  [kClone]() {
    const handle = this[kHandle];
    if (handle.id === undefined) {
      handle.id = `${process.pid}:${++lastId}`;
      shared.set(handle.id, new WeakRef(handle));
      forget.register(handle, handle.id);
    }
    return { data: handle, deserializeInfo: 'internal/blocklist:BlockList' };
  }
  [kDeserialize]({ id, addresses, subnets, ranges }) { this[kHandle] = shared.get(id)?.deref() ?? { addresses, subnets, ranges, id: undefined }; }
  [inspect.custom](depth, options) {
    if (depth < 0) return this;
    return `BlockList ${inspect({ rules: this.rules }, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
  }
  #address(address, family) {
    const a = toAddress(address, family, 'address');
    return [numeric(a.address, a.family), `Address: ${label(a.family)} ${a.address}`];
  }
  addAddress(address, family = 'ipv4') {
    const [n, text] = this.#address(address, family), { addresses } = this[kHandle];
    addresses.delete(n); // the newest is the last
    addresses.set(n, text);
  }
  addAddresses(addresses, family = 'ipv4') {
    if (!Array.isArray(addresses)) throw new ERR_INVALID_ARG_TYPE('addresses', 'Array', addresses);
    // All of them are looked at before any is added.
    for (const a of addresses.map((each, i) => toAddress(each, family, `addresses[${i}]`))) this.addAddress(a);
  }
  #range(start, end, family) {
    const a = toAddress(start, family, 'start'), b = toAddress(end, family, 'end');
    return { lo: numeric(a.address, a.family), hi: numeric(b.address, b.family), start: a, comparable: a.family === b.family, text: `Range: ${label(a.family)} ${a.address}-${b.address}` };
  }
  addRange(first, last, family = 'ipv4') {
    const { start, comparable, ...rule } = this.#range(first, last, family);
    if (rule.lo > rule.hi && (comparable || isMapped(rule.lo) === isMapped(rule.hi))) throw new ERR_INVALID_ARG_VALUE('start', start, 'must come before end');
    this[kHandle].ranges.unshift(rule);
  }
  #subnet(network, prefix, family) {
    const a = toAddress(network, family, 'network'), size = a.family === 'ipv4' ? 32 : 128;
    validateInt32(prefix, 'prefix', 0, size);
    const n = numeric(a.address, a.family), rest = (1n << BigInt(size - prefix)) - 1n;
    return { lo: n & ~rest, hi: n | rest, text: `Subnet: ${label(a.family)} ${a.address}/${prefix}` };
  }
  addSubnet(network, prefix, family = 'ipv4') { this[kHandle].subnets.unshift(this.#subnet(network, prefix, family)); }
  addCIDR(cidr) { this.addSubnet(...parseCIDR(cidr)); }
  addCIDRs(cidrs) {
    if (!Array.isArray(cidrs)) throw new ERR_INVALID_ARG_TYPE('cidrs', 'Array', cidrs);
    // All of them are looked at before any is added.
    const parsed = cidrs.map((c, i) => { validateString(c, `cidrs[${i}]`); return parseCIDR(c); });
    for (const p of parsed) this.addSubnet(...p);
  }
  /** Drops the first of `rules` that says the same. */
  #remove(rules, { text }) { const at = rules.findIndex((r) => r.text === text); if (at !== -1) rules.splice(at, 1); }
  removeAddress(address, family = 'ipv4') { this[kHandle].addresses.delete(this.#address(address, family)[0]); }
  removeRange(start, end, family = 'ipv4') { this.#remove(this[kHandle].ranges, this.#range(start, end, family)); }
  removeSubnet(network, prefix, family = 'ipv4') { this.#remove(this[kHandle].subnets, this.#subnet(network, prefix, family)); }
  removeCIDR(cidr) { this.removeSubnet(...parseCIDR(cidr)); }
  get size() { const { addresses, subnets, ranges } = this[kHandle]; return addresses.size + subnets.length + ranges.length; }
  clear() { Object.assign(this[kHandle], none()); }
  check(address, family = 'ipv4') {
    if (SocketAddress.isSocketAddress(address)) ({ address, family } = address);
    else {
      validateString(address, 'address');
      validateString(family, 'family');
      if (address.indexOf('%') > 39) return false; // as libuv before 1.53, which cuts it off there
      family = family.toLowerCase() === 'ipv4' ? 'ipv4' : 'ipv6';
      if ((address = plainAddress(address, family)) === undefined) return false;
    }
    const n = numeric(address, family), { addresses, subnets, ranges } = this[kHandle];
    if (addresses.has(n) || subnets.some(({ lo, hi }) => n >= lo && n <= hi)) return true;
    // An address of IPv4 has no place among those of IPv6 that stand for none.
    if (family === 'ipv4') return ranges.some(({ lo, hi }) => isMapped(lo) && isMapped(hi) && n >= lo && n <= hi);
    return ranges.some(({ lo, hi }) => n >= lo && n <= hi);
  }
  get rules() {
    const { addresses, subnets, ranges } = this[kHandle];
    return [...[...addresses.values()].reverse(), ...[...subnets, ...ranges].map((r) => r.text)];
  }
  toJSON() { return this.rules; }
  fromJSON(data) {
    if (typeof data === 'string') data = JSON.parse(data);
    if (!Array.isArray(data) || !data.every((text) => typeof text === 'string')) throw new ERR_INVALID_ARG_TYPE('data', ['string', 'string[]'], data);
    for (const text of data) {
      const m = /^(Address|Range|Subnet): (IPv[46]) (.*)$/.exec(text);
      if (!m) continue; // as Node does
      const family = m[2].toLowerCase();
      if (m[1] === 'Address') this.addAddress(m[3], family);
      else if (m[1] === 'Range') this.addRange(...m[3].split('-'), family);
      else { const i = m[3].lastIndexOf('/'); this.addSubnet(m[3].slice(0, i), Number(m[3].slice(i + 1)), family); }
    }
  }
}
module.exports = { BlockList, SocketAddress };
