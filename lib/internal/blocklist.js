'use strict';
const { inspect } = require('internal/inspect');
const { isIP } = require('internal/net');
const { address: decode, inetAddr } = require('internal/stream_handle');
const { codes: { ERR_INVALID_ADDRESS, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateInt32, validateObject, validateOneOf, validatePort, validateString, validateUint32 } = require('internal/validators');

const { markTransferMode, kClone, kDeserialize } = require('internal/worker/js_transferable');

const kAddress = Symbol('address');
class SocketAddress {
  #address; #family; #port; #flowlabel;
  static isSocketAddress(value) { return value !== null && typeof value === 'object' && kAddress in value; }
  constructor(options = {}) {
    validateObject(options, 'options');
    let { family = 'ipv4' } = options;
    const { address = family === 'ipv4' ? '127.0.0.1' : '::', port = 0, flowlabel = 0 } = options;
    if (typeof family?.toLowerCase === 'function') family = family.toLowerCase();
    validateOneOf(family, 'options.family', ['ipv4', 'ipv6']);
    validateString(address, 'options.address');
    validatePort(port, 'options.port');
    validateUint32(flowlabel, 'options.flowlabel', false);
    // read as libuv does: up to a NUL, and without the zone
    const plain = address.replace(family === 'ipv4' ? /\0[^]*/ : /[\0%][^]*/, ''), kind = family === 'ipv4' ? 4 : 6;
    if (isIP(plain) !== kind) throw new ERR_INVALID_ADDRESS();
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

/** An address as a BigInt; IPv4-mapped IPv6 addresses count as IPv4. */
function numeric(address, family) {
  const raw = inetAddr(address, 0, family === 'ipv6' ? 6 : 4);
  let bytes = family === 'ipv6' ? raw.subarray(8, 24) : raw.subarray(4, 8);
  if (family === 'ipv6' && bytes.subarray(0, 10).every((b) => b === 0) && bytes[10] === 255 && bytes[11] === 255) { bytes = bytes.subarray(12); family = 'ipv4'; }
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  return { n, family };
}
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

// Copies made with postMessage() or structuredClone() share their rules within a process. Another
// thread is another process and gets the rules as they are then.
const kHandle = Symbol('kHandle');
const shared = new Map(), forget = new FinalizationRegistry((id) => { if (shared.get(id)?.deref() === undefined) shared.delete(id); });
let lastId = 0;

class BlockList {
  constructor() { this[kHandle] = { rules: [], id: undefined }; markTransferMode(this, true, false); }
  static PRIVATE_RANGES = Object.freeze([
    '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', // RFC 1918
    '127.0.0.0/8', '::1/128', '169.254.0.0/16', 'fe80::/10', // loopback, link-local
    'fc00::/7', // unique local
  ]);
  static isBlockList(value) { return value !== null && typeof value === 'object' && kHandle in value; }
  get #rules() { return this[kHandle].rules; }
  set #rules(rules) { this[kHandle].rules = rules; }
  [kClone]() {
    const handle = this[kHandle];
    if (handle.id === undefined) {
      handle.id = `${process.pid}:${++lastId}`;
      shared.set(handle.id, new WeakRef(handle));
      forget.register(handle, handle.id);
    }
    return { data: { id: handle.id, rules: handle.rules }, deserializeInfo: 'internal/blocklist:BlockList' };
  }
  [kDeserialize]({ id, rules }) { this[kHandle] = shared.get(id)?.deref() ?? { rules, id: undefined }; }
  [inspect.custom](depth, options) {
    if (depth < 0) return this;
    return `BlockList ${inspect({ rules: this.rules }, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
  }
  addAddress(address, family = 'ipv4') {
    const a = toAddress(address, family, 'address');
    this.#add({ kind: 'address', family: a.family, a: a.address, text: `Address: ${label(a.family)} ${a.address}` });
  }
  addAddresses(addresses, family = 'ipv4') {
    if (!Array.isArray(addresses)) throw new ERR_INVALID_ARG_TYPE('addresses', 'Array', addresses);
    // All of them are looked at before any is added.
    for (const a of addresses.map((each, i) => toAddress(each, family, `addresses[${i}]`))) this.addAddress(a);
  }
  addRange(start, end, family = 'ipv4') {
    const a = toAddress(start, family, 'start'), b = toAddress(end, family, 'end');
    if (numeric(a.address, a.family).n > numeric(b.address, b.family).n) throw new ERR_INVALID_ARG_VALUE('start', start, 'must come before end');
    this.#add({ kind: 'range', family: a.family, a: a.address, b: b.address, text: `Range: ${label(a.family)} ${a.address}-${b.address}` });
  }
  addSubnet(network, prefix, family = 'ipv4') {
    const a = toAddress(network, family, 'network');
    validateInt32(prefix, 'prefix', 0, a.family === 'ipv4' ? 32 : 128);
    this.#add({ kind: 'subnet', family: a.family, a: a.address, prefix, text: `Subnet: ${label(a.family)} ${a.address}/${prefix}` });
  }
  addCIDR(cidr) { this.addSubnet(...parseCIDR(cidr)); }
  addCIDRs(cidrs) {
    if (!Array.isArray(cidrs)) throw new ERR_INVALID_ARG_TYPE('cidrs', 'Array', cidrs);
    // All of them are looked at before any is added.
    const parsed = cidrs.map((c, i) => { validateString(c, `cidrs[${i}]`); return parseCIDR(c); });
    for (const p of parsed) this.addSubnet(...p);
  }
  #remove(rule) { this.#rules = this.#rules.filter((r) => r.text !== rule.text); }
  removeAddress(address, family = 'ipv4') { this.#undo(() => this.addAddress(address, family)); }
  removeRange(start, end, family = 'ipv4') { this.#undo(() => this.addRange(start, end, family)); }
  removeSubnet(network, prefix, family = 'ipv4') { this.#undo(() => this.addSubnet(network, prefix, family)); }
  removeCIDR(cidr) { this.removeSubnet(...parseCIDR(cidr)); }
  #removing = false;
  #add(rule) {
    if (this.#removing) this.#remove(rule);
    else if (rule.kind !== 'address' || !this.#rules.some((r) => r.text === rule.text)) this.#rules.unshift(rule);
  }
  /** Drops the rules that `add` would make. */
  #undo(add) { this.#removing = true; try { add(); } finally { this.#removing = false; } }
  get size() { return this.#rules.length; }
  clear() { this.#rules = []; }
  check(address, family = 'ipv4') {
    let a = address;
    if (!SocketAddress.isSocketAddress(address)) {
      validateString(address, 'address');
      validateString(family, 'family');
      if (address.indexOf('%') > 39) return false; // as libuv before 1.53, which cuts it off there
      try { a = new SocketAddress({ address, family: family.toLowerCase() }); } catch { return false; }
    }
    const x = numeric(a.address, a.family);
    return this.#rules.some((r) => {
      const lo = numeric(r.a, r.family);
      if (lo.family !== x.family) return false;
      if (r.kind === 'address') return lo.n === x.n;
      if (r.kind === 'range') return x.n >= lo.n && x.n <= numeric(r.b, r.family).n;
      const width = x.family === 'ipv4' ? 32 : 128;
      const prefix = r.family === 'ipv6' && x.family === 'ipv4' ? Math.max(0, r.prefix - 96) : r.prefix;
      return x.n >> BigInt(width - prefix) === lo.n >> BigInt(width - prefix);
    });
  }
  get rules() { return this.#rules.map((r) => r.text); }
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
