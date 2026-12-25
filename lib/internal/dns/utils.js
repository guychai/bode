'use strict';
// What the callback and the promise side of dns share.
const { codes: { ERR_DNS_SET_SERVERS_FAILED, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_IP_ADDRESS } } = require('internal/errors');
const { isIP } = require('internal/net');
const { getOption } = require('internal/options');
const { validateArray, validateBoolean, validateInt32, validateNumber, validateOneOf, validatePort, validateString, validateStringWithoutNullBytes, validateUint32 } = require('internal/validators');
const cares = require('internal/dns/cares');

const kDnsPort = 53;
const orders = ['verbatim', 'ipv4first', 'ipv6first'];
const families = [0, 4, 6];

/** [family, ip, port] of `1.2.3.4`, `1.2.3.4:53`, `::1`, `[::1]` or `[::1]:53`. */
function parseServer(server) {
  if (isIP(server) !== 0) return [isIP(server), server, kDnsPort];
  let ip, rest;
  if (server[0] === '[') {
    const end = server.indexOf(']');
    ip = server.slice(1, end === -1 ? 1 : end);
    rest = server.slice(end + 1);
  } else {
    const colon = server.lastIndexOf(':');
    ip = colon === -1 ? server : server.slice(0, colon);
    rest = colon === -1 ? '' : server.slice(colon);
    if (rest !== '' && !/^:\d+$/.test(rest)) throw new ERR_INVALID_IP_ADDRESS(server);
  }
  if (isIP(ip) === 0) throw new ERR_INVALID_IP_ADDRESS(server);
  const port = Number(/^:(\d+)$/.exec(rest)?.[1] ?? 0) || kDnsPort;
  validatePort(port);
  return [isIP(ip), ip, port];
}

class ResolverBase {
  constructor(options = undefined) {
    const { timeout = -1, tries = 4, maxTimeout = 0 } = { ...options };
    validateInt32(timeout, 'options.timeout', -1);
    validateInt32(tries, 'options.tries', 1);
    validateUint32(maxTimeout, 'options.maxTimeout');
    this._handle = new cares.ChannelWrap(timeout, tries, maxTimeout);
  }
  cancel() { this._handle.cancel(); }
  getServers() {
    return (this._handle.getServers() ?? []).map(([ip, port]) => (port === kDnsPort ? ip : `${isIP(ip) === 6 ? `[${ip}]` : ip}:${port}`));
  }
  setServers(servers) {
    validateArray(servers, 'servers');
    const list = [];
    // forEach, because holes are skipped
    servers.forEach((server, i) => { validateString(server, `servers[${i}]`); list.push(parseServer(server)); });
    const err = this._handle.setServers(list);
    if (err !== 0) throw new ERR_DNS_SET_SERVERS_FAILED(cares.strerror(err), servers);
  }
  setLocalAddress(ipv4, ipv6) {
    validateStringWithoutNullBytes(ipv4, 'ipv4');
    if (ipv6 !== undefined) validateStringWithoutNullBytes(ipv6, 'ipv6');
    this._handle.setLocalAddress(ipv4, ipv6);
  }
}

const methods = {
  resolveAny: 'ANY', resolve4: 'A', resolve6: 'AAAA', resolveCaa: 'CAA', resolveCname: 'CNAME', resolveMx: 'MX', resolveNs: 'NS',
  resolveTlsa: 'TLSA', resolveTxt: 'TXT', resolveSrv: 'SRV', resolvePtr: 'PTR', resolveNaptr: 'NAPTR', resolveSoa: 'SOA',
};
/** A Resolver whose methods are made by `makeQuery(binding)`, and those methods by record type. */
function createResolverClass(makeQuery) {
  const byType = { __proto__: null };
  class Resolver extends ResolverBase {}
  for (const [method, type] of Object.entries(methods)) Resolver.prototype[method] = byType[type] = makeQuery(`query${type[0]}${type.slice(1).toLowerCase()}`);
  Resolver.prototype.reverse = makeQuery('getHostByAddr');
  return { Resolver, byType };
}

let current;
/** Gives `target` the functions of `source`, a Resolver's prototype, acting on the default resolver. */
function bindDefaultResolver(target, source) {
  current ??= new ResolverBase();
  for (const name of ['getServers', 'resolve', ...Object.keys(methods).sort(), 'reverse']) target[name] = source[name].bind(current);
}
/** Replaces the default resolver by one that asks `servers`; queries under way are not disturbed. */
function setDefaultServers(Resolver, servers) {
  const resolver = new Resolver();
  resolver.setServers(servers);
  current = resolver;
}

let defaultOrder;
function getDefaultResultOrder() {
  if (defaultOrder === undefined) {
    const option = getOption('--dns-result-order');
    if (option) validateOneOf(option, '--dns-result-order', orders);
    defaultOrder = option || 'verbatim';
  }
  return defaultOrder;
}
function setDefaultResultOrder(value) { validateOneOf(value, 'dnsOrder', orders); defaultOrder = value; }

/** The checked options of a lookup. `byName` allows families as 'IPv4' and 'IPv6'. */
function lookupOptions(options, byName) {
  const out = { family: 0, hints: 0, all: false, order: getDefaultResultOrder() };
  if (typeof options === 'number') {
    validateOneOf(options, 'family', families);
    out.family = options + 0;
    return out;
  }
  if (options !== undefined && typeof options !== 'object') throw new ERR_INVALID_ARG_TYPE('options', ['integer', 'object'], options);
  const { hints, family, all, verbatim, order } = options ?? {};
  if (hints != null) {
    validateNumber(hints, 'options.hints');
    out.hints = hints >>> 0;
    if ((out.hints & ~(cares.AI_ADDRCONFIG | cares.AI_ALL | cares.AI_V4MAPPED)) !== 0) throw new ERR_INVALID_ARG_VALUE('hints', out.hints);
  }
  if (family != null) {
    if (byName && (family === 'IPv4' || family === 'IPv6')) out.family = Number(family[3]);
    else { validateOneOf(family, 'options.family', families); out.family = family + 0; }
  }
  if (all != null) { validateBoolean(all, 'options.all'); out.all = all; }
  if (verbatim != null) { validateBoolean(verbatim, 'options.verbatim'); out.order = verbatim ? 'verbatim' : 'ipv4first'; }
  if (order != null) { validateOneOf(order, 'options.order', orders); out.order = order; }
  return out;
}

/** Starts a lookup for `req`, whose `oncomplete` gets the addresses. Returns 0 or an error. */
function startLookup(req, hostname, { family, hints, order }) {
  return cares.getaddrinfo(req, hostname, family, hints, order === 'ipv4first' ? cares.DNS_ORDER_IPV4_FIRST : order === 'ipv6first' ? cares.DNS_ORDER_IPV6_FIRST : cares.DNS_ORDER_VERBATIM);
}

const names = 'NODATA FORMERR SERVFAIL NOTFOUND NOTIMP REFUSED BADQUERY BADNAME BADFAMILY BADRESP CONNREFUSED TIMEOUT EOF FILE NOMEM DESTRUCTION BADSTR BADFLAGS NONAME BADHINTS NOTINITIALIZED LOADIPHLPAPI ADDRGETNETWORKPARAMS CANCELLED';
const errorCodes = Object.fromEntries(names.split(' ').map((name) => [name, name === 'EOF' ? name : `E${name}`]));

module.exports = { createResolverClass, bindDefaultResolver, setDefaultServers, getDefaultResultOrder, setDefaultResultOrder, lookupOptions, startLookup, errorCodes };
