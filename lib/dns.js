'use strict';
// Names and addresses: lookups as the system does them, and queries to name servers.
const { DNSException, codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_MISSING_ARGS } } = require('internal/errors');
const { isIP } = require('internal/net');
const { customPromisifyArgs } = require('internal/util');
const { validateFunction, validatePort, validateString, validateStringWithoutNullBytes } = require('internal/validators');
const { hasObserver, startPerf, stopPerf } = require('internal/perf_observe');
const { tracing, traceBegin, traceEnd } = require('internal/trace_events');
const kTrace = Symbol('kTraceEvent');
const cares = require('internal/dns/cares');
const { createResolverClass, bindDefaultResolver, setDefaultServers, getDefaultResultOrder, setDefaultResultOrder, lookupOptions, startLookup, errorCodes } = require('internal/dns/utils');
const kEntry = Symbol('kPerfHooksDnsContext');
let promises = null;

const traceName = (name) => ({ __proto__: null, queryA: 'resolve4', queryAaaa: 'resolve6', getHostByAddr: 'reverse' }[name] ?? name.replace(/^query/, 'resolve'));
/** Observers hear about a request that began, and again with its results. */
const began = (req, entry) => { if (tracing.on) traceBegin(req, kTrace, 'node.dns.native', traceName(entry.name)); if (hasObserver('dns')) startPerf(req, kEntry, { type: 'dns', ...entry }); };
const ended = (req, detail) => { if (req[kTrace]) traceEnd(req, kTrace); if (req[kEntry] && hasObserver('dns')) stopPerf(req, kEntry, detail); };

function onlookup(err, addresses) {
  if (err) { this.callback(new DNSException(err, 'getaddrinfo', this.hostname)); return; }
  this.callback(null, addresses[0], this.family || isIP(addresses[0]));
  ended(this, { addresses });
}
function onlookupall(err, addresses) {
  if (err) { this.callback(new DNSException(err, 'getaddrinfo', this.hostname)); return; }
  const found = addresses.map((address) => ({ address, family: this.family || isIP(address) }));
  this.callback(null, found);
  ended(this, { addresses: found });
}
function lookup(hostname, options, callback) {
  if (hostname) validateStringWithoutNullBytes(hostname, 'hostname');
  if (typeof options === 'function') { callback = options; options = undefined; } else {
    const last = arguments.length === 2 && options !== undefined && typeof options !== 'object' && typeof options !== 'number' ? options : callback;
    validateFunction(last, 'callback');
  }
  const settings = lookupOptions(options, true), { all, family, hints, order } = settings;
  if (!hostname) throw new ERR_INVALID_ARG_VALUE('hostname', hostname, 'must be a non-empty string');
  const literal = isIP(hostname);
  if (literal !== 0) {
    if (all) process.nextTick(callback, null, [{ address: hostname, family: literal }]); else process.nextTick(callback, null, hostname, literal);
    return {};
  }
  const req = Object.assign(new cares.GetAddrInfoReqWrap(), { callback, family, hostname, oncomplete: all ? onlookupall : onlookup });
  const err = startLookup(req, hostname, settings);
  if (err) { process.nextTick(callback, new DNSException(err, 'getaddrinfo', hostname)); return {}; }
  began(req, { name: 'lookup', detail: { hostname, family, hints, verbatim: order === 'verbatim', order } });
  return req;
}
Object.defineProperty(lookup, customPromisifyArgs, { __proto__: null, value: ['address', 'family'], enumerable: false });

function onlookupservice(err, hostname, service) {
  if (err) { this.callback(new DNSException(err, 'getnameinfo', this.hostname)); return; }
  this.callback(null, hostname, service);
  ended(this, { hostname, service });
}
function lookupService(address, port, callback) {
  if (arguments.length !== 3) throw new ERR_MISSING_ARGS('address', 'port', 'callback');
  validateString(address, 'address');
  if (isIP(address) === 0) throw new ERR_INVALID_ARG_VALUE('address', address);
  validatePort(port);
  validateFunction(callback, 'callback');
  port = +port + 0;
  const req = Object.assign(new cares.GetNameInfoReqWrap(), { callback, hostname: address, port, oncomplete: onlookupservice });
  const err = cares.getnameinfo(req, address, port);
  if (err) throw new DNSException(err, 'getnameinfo', address);
  began(req, { name: 'lookupService', detail: { host: address, port } });
  return req;
}
Object.defineProperty(lookupService, customPromisifyArgs, { __proto__: null, value: ['hostname', 'service'], enumerable: false });

function onresolve(err, result, ttls) {
  if (err) { this.callback(new DNSException(err, this.bindingName, this.hostname)); return; }
  if (ttls && this.ttl) result = result.map((address, i) => ({ address, ttl: ttls[i] }));
  this.callback(null, result);
  ended(this, { result });
}
function makeQuery(binding) {
  function query(name, /* options, */ callback) {
    let options;
    if (arguments.length > 2) { options = callback; callback = arguments[2]; }
    validateStringWithoutNullBytes(name, 'name');
    validateFunction(callback, 'callback');
    const req = Object.assign(new cares.QueryReqWrap(), { bindingName: binding, callback, hostname: name, oncomplete: onresolve, ttl: Boolean(options?.ttl) });
    const err = this._handle[binding](req, name);
    if (err) throw new DNSException(err, binding, name);
    began(req, { name: binding, detail: { host: name, ttl: req.ttl } });
    return req;
  }
  Object.defineProperty(query, 'name', { __proto__: null, value: binding });
  return query;
}
const { Resolver, byType } = createResolverClass(makeQuery);
Resolver.prototype.resolve = function resolve(hostname, rrtype, callback) {
  let query;
  if (typeof rrtype === 'string') query = byType[rrtype];
  else if (typeof rrtype === 'function') { query = byType.A; callback = rrtype; } else throw new ERR_INVALID_ARG_TYPE('rrtype', 'string', rrtype);
  if (typeof query !== 'function') throw new ERR_INVALID_ARG_VALUE('rrtype', rrtype);
  return Reflect.apply(query, this, [hostname, callback]);
};

function defaultResolverSetServers(servers) {
  setDefaultServers(Resolver, servers);
  bindDefaultResolver(module.exports, Resolver.prototype);
  if (promises !== null) bindDefaultResolver(promises, promises.Resolver.prototype);
}
module.exports = {
  lookup, lookupService, Resolver, getDefaultResultOrder, setDefaultResultOrder,
  setServers: defaultResolverSetServers,
  ADDRCONFIG: cares.AI_ADDRCONFIG, ALL: cares.AI_ALL, V4MAPPED: cares.AI_V4MAPPED,
  ...errorCodes,
};
bindDefaultResolver(module.exports, Resolver.prototype);
Object.defineProperty(module.exports, 'promises', { __proto__: null, configurable: true, enumerable: true, get() { return promises ??= require('internal/dns/promises'); } });
