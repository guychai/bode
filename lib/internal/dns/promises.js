'use strict';
// dns.promises: each function starts a request and settles a promise with its outcome.
const { DNSException, codes: { ERR_INVALID_ARG_VALUE, ERR_MISSING_ARGS } } = require('internal/errors');
const { isIP } = require('internal/net');
const { validatePort, validateString, validateStringWithoutNullBytes } = require('internal/validators');
const { hasObserver, startPerf, stopPerf } = require('internal/perf_observe');
const { tracing, traceBegin, traceEnd } = require('internal/trace_events');
const kTrace = Symbol('kTraceEvent');
const cares = require('internal/dns/cares');
const { createResolverClass, bindDefaultResolver, setDefaultServers, getDefaultResultOrder, setDefaultResultOrder, lookupOptions, startLookup, errorCodes } = require('internal/dns/utils');
const kEntry = Symbol('kPerfHooksDnsContext');

/**
 * `start(req)` begins the request; `convert(...results)` makes what the promise gets, and
 * `entry` describes it to performance observers.
 */
function request(req, start, syscall, name, convert, entry) {
  return new Promise((resolve, reject) => {
    req.resolve = resolve;
    req.reject = reject;
    req.oncomplete = function(err, ...results) {
      if (this[kTrace]) traceEnd(this, kTrace);
      if (err) { this.reject(new DNSException(err, syscall, name)); return; }
      const [value, detail] = convert(...results);
      this.resolve(value);
      if (this[kEntry] && hasObserver('dns')) stopPerf(this, kEntry, detail);
    };
    const err = start(req);
    if (err) reject(new DNSException(err, syscall, name));
    else { if (tracing.on) traceBegin(req, kTrace, 'node.dns.native', entry.name); if (hasObserver('dns')) startPerf(req, kEntry, { type: 'dns', ...entry }); }
  });
}

function lookup(hostname, options) {
  if (hostname) validateStringWithoutNullBytes(hostname, 'hostname');
  const settings = lookupOptions(options, false), { all, family, hints, order } = settings;
  if (!hostname) return Promise.reject(new ERR_INVALID_ARG_VALUE('hostname', hostname, 'must be a non-empty string'));
  const literal = isIP(hostname);
  if (literal !== 0) { const result = { address: hostname, family: literal }; return Promise.resolve(all ? [result] : result); }
  const req = Object.assign(new cares.GetAddrInfoReqWrap(), { family, hostname });
  return request(req, (r) => startLookup(r, hostname, settings), 'getaddrinfo', hostname, (addresses) => {
    const found = addresses.map((address) => ({ address, family: family || isIP(address) }));
    return [all ? found : found[0], { addresses: all ? found : addresses }];
  }, { name: 'lookup', detail: { hostname, family, hints, verbatim: order === 'verbatim', order } });
}

function lookupService(address, port) {
  if (arguments.length !== 2) throw new ERR_MISSING_ARGS('address', 'port');
  validateString(address, 'address');
  if (isIP(address) === 0) throw new ERR_INVALID_ARG_VALUE('address', address);
  validatePort(port);
  const req = Object.assign(new cares.GetNameInfoReqWrap(), { hostname: address, port: +port });
  return request(req, (r) => cares.getnameinfo(r, address, +port), 'getnameinfo', address,
                 (hostname, service) => [{ hostname, service }, { hostname, service }], { name: 'lookupService', detail: { host: address, port: +port } });
}

function makeQuery(binding) {
  function query(name, options) {
    validateStringWithoutNullBytes(name, 'name');
    const ttl = Boolean(options?.ttl);
    const req = Object.assign(new cares.QueryReqWrap(), { bindingName: binding, hostname: name, ttl });
    return request(req, (r) => this._handle[binding](r, name), binding, name, (result, ttls) => {
      if (ttls && ttl) result = result.map((address, i) => ({ address, ttl: ttls[i] }));
      return [result, { result }];
    }, { name: binding, detail: { host: name, ttl } });
  }
  Object.defineProperty(query, 'name', { __proto__: null, value: binding });
  return query;
}
const { Resolver, byType } = createResolverClass(makeQuery);
Resolver.prototype.resolve = function resolve(hostname, rrtype) {
  if (rrtype === undefined) return Reflect.apply(byType.A, this, [hostname]);
  validateString(rrtype, 'rrtype');
  if (typeof byType[rrtype] !== 'function') throw new ERR_INVALID_ARG_VALUE('rrtype', rrtype);
  return Reflect.apply(byType[rrtype], this, [hostname]);
};

module.exports = {
  lookup, lookupService, Resolver, getDefaultResultOrder, setDefaultResultOrder,
  setServers(servers) { setDefaultServers(Resolver, servers); bindDefaultResolver(module.exports, Resolver.prototype); },
  ...errorCodes,
};
bindDefaultResolver(module.exports, Resolver.prototype);
