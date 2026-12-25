'use strict';
const v4Seg = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)';
const v4 = `(?:${v4Seg}\\.){3}${v4Seg}`;
const v6Seg = '(?:[0-9a-fA-F]{1,4})';
const v4Reg = new RegExp(`^${v4}$`);
const v6Reg = new RegExp('^(?:' +
  `(?:${v6Seg}:){7}(?:${v6Seg}|:)|` +
  `(?:${v6Seg}:){6}(?:${v4}|:${v6Seg}|:)|` +
  `(?:${v6Seg}:){5}(?::${v4}|(?::${v6Seg}){1,2}|:)|` +
  `(?:${v6Seg}:){4}(?:(?::${v6Seg}){0,1}:${v4}|(?::${v6Seg}){1,3}|:)|` +
  `(?:${v6Seg}:){3}(?:(?::${v6Seg}){0,2}:${v4}|(?::${v6Seg}){1,4}|:)|` +
  `(?:${v6Seg}:){2}(?:(?::${v6Seg}){0,3}:${v4}|(?::${v6Seg}){1,5}|:)|` +
  `(?:${v6Seg}:){1}(?:(?::${v6Seg}){0,4}:${v4}|(?::${v6Seg}){1,6}|:)|` +
  `(?::(?:(?::${v6Seg}){0,5}:${v4}|(?::${v6Seg}){1,7}|:))` +
  ')(?:%[0-9a-zA-Z-.:]{1,})?$');
const isIPv4 = (s) => v4Reg.test(`${s}`);
const isIPv6 = (s) => v6Reg.test(`${s}`);
const isIP = (s) => (isIPv4(s) ? 4 : isIPv6(s) ? 6 : 0);
/** The method by which a socket with a handle of its own kind takes another one while it tries addresses. */
const kReinitializeHandle = Symbol('kReinitializeHandle');
module.exports = {
  isIP, isIPv4, isIPv6, kReinitializeHandle,
  // what a socket keeps of its options until it has a handle, and the mark of arguments that need no more parsing
  kSetNoDelay: Symbol('kSetNoDelay'), kSetKeepAlive: Symbol('kSetKeepAlive'), kSetKeepAliveInitialDelay: Symbol('kSetKeepAliveInitialDelay'), normalizedArgsSymbol: Symbol('normalizedArgs'),
};
