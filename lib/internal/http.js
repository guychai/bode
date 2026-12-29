'use strict';
// Shared by the http modules: symbols, the cached date header and proxies set in the environment.
const { URL } = require('internal/url');
const { isIPv4 } = require('internal/net');
const { setUnrefTimeout } = require('internal/timers');
const { getOption } = require('internal/options');
const { codes: { ERR_INVALID_ARG_VALUE, ERR_PROXY_INVALID_CONFIG } } = require('internal/errors');
const { validateBoolean, validateOneOf } = require('internal/validators');

const kSeen = Symbol('kSeen'); // which headers a request has, as the parser found: 1 is Host, 2 Expect, -1 not known

/** Makes `C` inherit from `Base`, and gives its prototype `methods` and (not enumerable) `accessors`. */
function extend(C, Base, ...parts) {
  Object.setPrototypeOf(C.prototype, Base.prototype);
  Object.setPrototypeOf(C, Base);
  members(C, ...parts);
}
/** Gives a class methods, accessors, methods, accessors ...: in the order of Node's. */
function members(C, ...parts) {
  parts.forEach((part, i) => {
    if (i % 2 === 0) Object.assign(C.prototype, part);
    else for (const k of Reflect.ownKeys(part)) Object.defineProperty(C.prototype, k, { __proto__: null, ...part[k], enumerable: false, configurable: false });
  });
}

let date, dateHeader;
function utcDate() {
  if (date === undefined) {
    const now = new Date();
    date = now.toUTCString();
    setUnrefTimeout(() => { date = dateHeader = undefined; }, 1000 - now.getMilliseconds());
  }
  return date;
}
const utcDateHeader = () => (dateHeader ??= `Date: ${utcDate()}\r\n`);

// ---- proxies

/** `proxyUrl` without its credentials, for messages. Works on text that does not parse, too. */
function redactProxyUrl(proxyUrl) {
  let text = `${proxyUrl}`;
  const url = URL.parse(text);
  if (url && (url.username || url.password)) {
    url.username = url.password = '';
    text = url.href;
  }
  // An unencoded delimiter keeps credentials out of the parsed URL, so hide all up to the last '@'.
  return text.includes('@') ? text.replace(/^((?:https?:)?[/\\\s]*)[\s\S]*@/i, '$1[redacted]@') : text;
}

const ipNumber = (ip) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
/** Whether an entry of NO_PROXY covers `host`. */
function bypasses(entry, host, port) {
  if (entry === '*' || entry === host || (port && entry === `${host}:${port}`)) return true;
  if (entry[0] === '.') return host === entry.slice(1) || host.endsWith(entry);
  if (entry.startsWith('*.')) return host.endsWith(entry.slice(1));
  if (entry.includes('-') && isIPv4(host)) {
    const [from, to] = entry.split('-').map((s) => s.trim());
    return isIPv4(from) && isIPv4(to) && ipNumber(host) >= ipNumber(from) && ipNumber(host) <= ipNumber(to);
  }
  return false;
}

const kForFetch = Symbol('kForFetch');
class ProxyConfig {
  constructor(proxyUrl, noProxy) {
    const url = URL.parse(proxyUrl);
    if (url === null) throw new ERR_PROXY_INVALID_CONFIG(`Invalid proxy URL: ${redactProxyUrl(proxyUrl)}`);
    const { hostname, port, protocol, username, password } = url;
    this.href = redactProxyUrl(proxyUrl);
    this.protocol = protocol;
    if (username || password) this.auth = `Basic ${Buffer.from(`${decodeURIComponent(username)}:${decodeURIComponent(password)}`).toString('base64')}`;
    this.bypassList = noProxy ? noProxy.split(',').map((s) => s.trim().toLowerCase()) : [];
    this.proxyConnectionOptions = { host: hostname[0] === '[' ? hostname.slice(1, -1) : hostname, port: port ? Number(port) : protocol === 'https:' ? 443 : 80 };
  }
  shouldUseProxy(hostname, port) {
    const host = hostname.toLowerCase();
    return !this.bypassList.some((entry) => bypasses(entry, host, port));
  }
}
/** The proxy URL that `env` sets for `protocol`, or null. */
function parseProxyUrl(env, protocol) {
  const url = protocol === 'https:' ? env.https_proxy || env.HTTPS_PROXY : env.http_proxy || env.HTTP_PROXY;
  if (!url) return null;
  if (/[\r\n]/.test(url)) throw new ERR_PROXY_INVALID_CONFIG(`Invalid proxy URL: ${redactProxyUrl(url)}`);
  return url;
}
function parseProxyConfigFromEnv(env, protocol) {
  if (protocol !== 'http:' && protocol !== 'https:') return null;
  const url = parseProxyUrl(env, protocol);
  // Other kinds of proxies may be handled by user code.
  if (url === null || !/^https?:\/\//.test(url)) return null;
  return new ProxyConfig(url, env.no_proxy || env.NO_PROXY);
}
const checkShouldUseProxy = (config, options) => !!config && !options.socketPath && config.shouldUseProxy(options.host || 'localhost', options.port);
const filterEnvForProxies = ({ http_proxy, HTTP_PROXY, https_proxy, HTTPS_PROXY, no_proxy, NO_PROXY }) => ({ __proto__: null, http_proxy, HTTP_PROXY, https_proxy, HTTPS_PROXY, no_proxy, NO_PROXY });
const getGlobalAgent = (proxyEnv, Agent) => new Agent({ keepAlive: true, scheduling: 'lifo', timeout: 5000, proxyEnv });
/** The environment to take proxies from when that was asked for on the command line or in the environment. */
const envForProxies = () => ((getOption('--use-env-proxy') ?? process.env.NODE_USE_ENV_PROXY === '1') ? process.env : undefined);

/** With proxies from the environment, a URL that does not parse fails at the start, before any user code. */
function checkEnvProxies() {
  const env = envForProxies();
  if (env === undefined) return;
  for (const url of [env.http_proxy || env.HTTP_PROXY, env.https_proxy || env.HTTPS_PROXY]) {
    if (!url) continue;
    try { new URL(url); } catch (err) { // eslint-disable-line no-new
      if (typeof err.input === 'string') err.input = redactProxyUrl(err.input);
      throw err;
    }
  }
}

/** Checks and stores the options that clients and servers have in common. */
function setHttpParserOptions(target, { insecureHTTPParser, httpValidation }) {
  if (insecureHTTPParser !== undefined) validateBoolean(insecureHTTPParser, 'options.insecureHTTPParser');
  target.insecureHTTPParser = insecureHTTPParser;
  if (httpValidation !== undefined) {
    validateOneOf(httpValidation, 'options.httpValidation', ['strict', 'relaxed', 'insecure']);
    if (insecureHTTPParser !== undefined) throw new ERR_INVALID_ARG_VALUE('options.httpValidation', httpValidation, 'cannot be used together with options.insecureHTTPParser');
  }
  target.httpValidation = httpValidation;
}

// What fetch() uses: its agents by protocol, and the environment set with http.setGlobalProxyFromEnv().
const forFetch = { agents: { __proto__: null }, env: undefined };
function fetchAgent(protocol, { Agent }) {
  return forFetch.agents[protocol] ??= Object.assign(new Agent({ keepAlive: true, proxyEnv: forFetch.env ?? envForProxies() }), { [kForFetch]: true });
}
function setFetchProxies(env) {
  const before = { ...forFetch };
  Object.assign(forFetch, { agents: { __proto__: null }, env });
  return () => { Object.assign(forFetch, before); };
}

module.exports = { kSeen,
  kForFetch, fetchAgent, setFetchProxies,
  kOutHeaders: Symbol('kOutHeaders'), kNeedDrain: Symbol('kNeedDrain'), kProxyConfig: Symbol('kProxyConfig'), kWaitForProxyTunnel: Symbol('kWaitForProxyTunnel'),
  extend, members, utcDate, utcDateHeader, checkShouldUseProxy, parseProxyConfigFromEnv, parseProxyUrl, redactProxyUrl, filterEnvForProxies, getGlobalAgent, envForProxies, checkEnvProxies, setHttpParserOptions,
  [require('internal/options').kSnapshot]: { forget() { date = dateHeader = undefined; } },
};
