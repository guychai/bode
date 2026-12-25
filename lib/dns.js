'use strict';
// Name lookup through /etc/hosts only so far: no queries to DNS servers yet.
const { isIP } = require('internal/net');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateBoolean, validateFunction, validateNumber, validateOneOf, validateString } = require('internal/validators');
const ADDRCONFIG = 32, V4MAPPED = 8, ALL = 16;
let resultOrder = 'verbatim';

function hosts() {
  const out = new Map();
  const read = sys.readFileText('/etc/hosts');
  const text = typeof read === 'string' ? read : '';
  for (const line of text.split('\n')) {
    const [ip, ...names] = line.replace(/#.*/, '').trim().split(/\s+/);
    if (!isIP(ip)) continue;
    for (const n of names) { const k = n.toLowerCase(); if (!out.has(k)) out.set(k, []); out.get(k).push(ip); }
  }
  return out;
}

function lookup(hostname, options, callback) {
  let hints = 0, family = 0, all = false, order = resultOrder;
  if (hostname) validateString(hostname, 'hostname');
  if (typeof options === 'function') { callback = options; family = 0; } else if (typeof options === 'number') {
    validateFunction(callback, 'callback');
    validateOneOf(options, 'family', [0, 4, 6]);
    family = options;
  } else if (options !== undefined && typeof options !== 'object') {
    validateFunction(arguments.length === 2 ? options : callback, 'callback');
    throw new ERR_INVALID_ARG_TYPE('options', ['integer', 'object'], options);
  } else {
    validateFunction(callback, 'callback');
    if (options?.hints != null) {
      validateNumber(options.hints, 'options.hints');
      hints = options.hints >>> 0;
      if ((hints & ~(ADDRCONFIG | ALL | V4MAPPED)) !== 0) throw new ERR_INVALID_ARG_VALUE('hints', hints);
    }
    if (options?.family != null) {
      if (options.family === 'IPv4') family = 4; else if (options.family === 'IPv6') family = 6;
      else { validateOneOf(options.family, 'options.family', [0, 4, 6]); family = options.family; }
    }
    if (options?.all != null) { validateBoolean(options.all, 'options.all'); all = options.all; }
    if (options?.verbatim != null) { validateBoolean(options.verbatim, 'options.verbatim'); order = options.verbatim ? 'verbatim' : 'ipv4first'; }
    if (options?.order != null) { validateOneOf(options.order, 'options.order', ['ipv4first', 'ipv6first', 'verbatim']); order = options.order; }
  }
  if (!hostname) {
    if (all) process.nextTick(callback, null, []); else process.nextTick(callback, null, null, family === 6 ? 6 : 4);
    return {};
  }
  const literal = isIP(hostname);
  if (literal) {
    if (all) process.nextTick(callback, null, [{ address: hostname, family: literal }]); else process.nextTick(callback, null, hostname, literal);
    return {};
  }
  const permission = require('internal/process/permission');
  if (!permission.allows('net', hostname) && !permission.audit) {
    process.nextTick(callback, Object.assign(new Error(`getaddrinfo ERR_ACCESS_DENIED ${hostname}`), { errno: undefined, code: 'ERR_ACCESS_DENIED', syscall: 'getaddrinfo', hostname }));
    return {};
  }
  const req = new GetAddrInfoReqWrap();
  Object.assign(req, { callback, family, hostname });
  require('internal/loop').queueRequest('GETADDRINFOREQWRAP', () => {
    const name = hostname.toLowerCase().replace(/\.$/, '');
    let found = hosts().get(name) ?? [];
    if (name === 'localhost' || name.endsWith('.localhost')) { if (found.length === 0) found = ['127.0.0.1', '::1']; }
    let list = [...new Set(found)].map((address) => ({ address, family: isIP(address) }));
    if (family !== 0) list = list.filter((a) => a.family === family);
    if (order !== 'verbatim') { const f = order === 'ipv4first' ? 4 : 6; list = [...list.filter((a) => a.family === f), ...list.filter((a) => a.family !== f)]; }
    if (list.length === 0) {
      const err = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
      err.errno = -3008; err.code = 'ENOTFOUND'; err.syscall = 'getaddrinfo'; err.hostname = hostname;
      callback(err);
    } else if (all) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  }, req);
  return req;
}
class GetAddrInfoReqWrap {}
Object.defineProperty(lookup, require('internal/util').customPromisifyArgs, { __proto__: null, value: ['address', 'family'], enumerable: false });

const setDefaultResultOrder = (value) => { validateOneOf(value, 'dnsOrder', ['verbatim', 'ipv4first', 'ipv6first']); resultOrder = value; };
const errorCodes = {
  NODATA: 'ENODATA', FORMERR: 'EFORMERR', SERVFAIL: 'ESERVFAIL', NOTFOUND: 'ENOTFOUND', NOTIMP: 'ENOTIMP', REFUSED: 'EREFUSED', BADQUERY: 'EBADQUERY', BADNAME: 'EBADNAME', BADFAMILY: 'EBADFAMILY',
  BADRESP: 'EBADRESP', CONNREFUSED: 'ECONNREFUSED', TIMEOUT: 'ETIMEOUT', EOF: 'EOF', FILE: 'EFILE', NOMEM: 'ENOMEM', DESTRUCTION: 'EDESTRUCTION', BADSTR: 'EBADSTR', BADFLAGS: 'EBADFLAGS', NONAME: 'ENONAME',
  BADHINTS: 'EBADHINTS', NOTINITIALIZED: 'ENOTINITIALIZED', LOADIPHLPAPI: 'ELOADIPHLPAPI', ADDRGETNETWORKPARAMS: 'EADDRGETNETWORKPARAMS', CANCELLED: 'ECANCELLED',
};
module.exports = {
  lookup, setDefaultResultOrder, getDefaultResultOrder: () => resultOrder, ADDRCONFIG, ALL, V4MAPPED, ...errorCodes,
  promises: { lookup: (hostname, options) => new Promise((resolve, reject) => lookup(hostname, options ?? {}, (err, address, family) => (err ? reject(err) : resolve(options?.all ? address : { address, family })))), setDefaultResultOrder, getDefaultResultOrder: () => resultOrder, ...errorCodes },
};
