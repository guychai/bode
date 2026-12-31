'use strict';
// Headers (https://fetch.spec.whatwg.org/#headers-class) and what the fetch classes share.
const { customInspectSymbol, kEnumerableProperty, trimOf } = require('internal/util');

const { markClass } = require('internal/worker/js_transferable');

const token = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const fail = (where, message) => new TypeError(`${where}: ${message}`);
const wrongThis = () => Object.assign(new TypeError('Illegal invocation'), { code: 'ERR_INVALID_THIS' });
function needArgs(where, got, need) { if (got < need) throw fail(where, `${need} argument${need === 1 ? '' : 's'} required, but${got ? ' only' : ''} ${got} found.`); }
/** A value as error messages show it. */
const shown = (v) => (typeof v === 'string' ? `"${v}"` : typeof v === 'bigint' ? `${v}n` : v !== null && (typeof v === 'object' || typeof v === 'function') ? require('internal/inspect').inspect(v) : String(v));
/** WebIDL's DOMString. `what` names the value. */
function domString(where, v, what) { if (typeof v === 'symbol') throw fail(where, `${what} is a symbol, which cannot be converted to a DOMString.`); return `${v}`; }
/** Whether `v` is a text that needs neither conversion nor trimming, as nearly all are: this takes less time than saying what would be wrong with it. */
function isPlain(v) {
  if (typeof v !== 'string' || v.length === 0 || v.length > 200) return false;
  for (let i = 0; i < v.length; i++) { const c = v.charCodeAt(i); if (c < 32 || c > 255) return false; }
  return v.charCodeAt(0) !== 32 && v.charCodeAt(v.length - 1) !== 32;
}
function byteString(where, v, what) {
  if (typeof v === 'symbol') throw fail(where, `${what} is a symbol, which cannot be converted to a ByteString.`);
  const s = `${v}`;
  const at = s.search(/[^\0-\xff]/);
  if (at !== -1) throw new TypeError(`Cannot convert argument to a ByteString because the character at index ${at} has a value of ${s.charCodeAt(at)} which is greater than 255.`);
  return s;
}
/** WebIDL's unsigned integers as undici makes them: negative ones stay so. With `clamp` the nearest that fits. */
function toInteger(v, bits, clamp = false) {
  let x = Number(v);
  if (Number.isNaN(x)) return 0;
  if (clamp) { x = Math.min(Math.max(x, 0), 2 ** bits - 1); return Math.floor(x) % 2 === 0 ? Math.floor(x) : Math.ceil(x); }
  return Number.isFinite(x) ? Math.trunc(x) % 2 ** bits + 0 : 0;
}
/** WebIDL's dictionary, or undefined for none. */
const toDictionary = (where, v) => { if (v !== undefined && v !== null && typeof v !== 'object' && typeof v !== 'function') throw fail(where, `Expected ${v} to be one of: Null, Undefined, Object.`); return v ?? undefined; };
/** Shows an instance as a class name and some of its values. */
const show = (name, values, depth, options) => `${name} ${require('internal/inspect').inspect(values, { ...options, depth: options.depth === undefined ? depth : options.depth })}`;
/** WebIDL's attributes of a class: enumerable members and a toStringTag. */
function expose(C, ...names) {
  for (const k of names) Object.defineProperty(C.prototype, k, kEnumerableProperty);
  Object.defineProperty(C.prototype, Symbol.toStringTag, { __proto__: null, value: C.name, configurable: true });
}
// the prototype of all iterators, out of reach of a program that changed those of arrays
const kIterator = Object.getPrototypeOf(Object.getPrototypeOf(function* () { /* nothing */ }).prototype);
/** The iterators of a class whose entries, `listOf(object)`, may change while they are read. */
function makeIterable(C, listOf) {
  const name = `${C.name} Iterator`;
  class Entries {
    #target; #kind; #index = 0; // -1 when it is done
    constructor(target, kind) { listOf(target); this.#target = target; this.#kind = kind; }
    next() {
      if (this === null || typeof this !== 'object' || !(#target in this)) throw new TypeError(`'next' called on an object that does not implement interface ${name}.`);
      const entry = this.#index < 0 ? undefined : listOf(this.#target)[this.#index++];
      if (entry === undefined) { this.#index = -1; return { value: undefined, done: true }; }
      const kind = this.#kind;
      return { value: kind === 'keys' ? entry[0] : kind === 'values' ? entry[1] : [entry[0], entry[1]], done: false };
    }
  }
  const proto = Entries.prototype, { next } = proto;
  delete proto.constructor;
  Object.setPrototypeOf(proto, kIterator);
  Object.defineProperties(proto, { next: { __proto__: null, enumerable: true }, [Symbol.toStringTag]: { __proto__: null, value: name, configurable: true } });
  const start = (target, kind) => new Entries(target, kind);
  const members = {
    __proto__: null,
    keys() { return start(this, 'keys'); }, values() { return start(this, 'values'); }, entries() { return start(this, 'entries'); },
    forEach(callback, thisArg = undefined) {
      listOf(this);
      needArgs(`${C.name}.forEach`, arguments.length, 1);
      if (typeof callback !== 'function') throw new TypeError(`Failed to execute 'forEach' on '${C.name}': parameter 1 is not of type 'Function'.`);
      // As in Node: a `next` of a program's own counts, other iterators do not. (The list may change meanwhile.)
      if (proto.next === next) {
        for (let i = 0, entry; (entry = listOf(this)[i]) !== undefined; i++) Reflect.apply(callback, thisArg, [entry[1], entry[0], this]);
      } else for (const [k, v] of start(this, 'entries')) Reflect.apply(callback, thisArg, [v, k, this]);
    },
  };
  for (const k in members) Object.defineProperty(C.prototype, k, { __proto__: null, value: members[k], writable: true, enumerable: true, configurable: true });
  Object.defineProperty(C.prototype, Symbol.iterator, { __proto__: null, value: members.entries, writable: true, enumerable: false, configurable: true });
}

/** A header list: names compare without case but keep the case first given. */
class HeaderList {
  constructor(from) { this.map = from ? new Map(from.map) : new Map(); this.cookies = from ? from.cookies.slice() : []; this.sorted = undefined; }
  append(name, value) {
    const key = name.toLowerCase(), had = this.map.get(key);
    this.sorted = undefined;
    if (key === 'set-cookie') this.cookies.push(value);
    this.map.set(key, had ? { name: had.name, value: `${had.value}${key === 'cookie' ? '; ' : ', '}${value}` } : { name, value });
  }
  set(name, value) { const key = name.toLowerCase(); this.sorted = undefined; if (key === 'set-cookie') this.cookies = [value]; this.map.set(key, { name, value }); }
  delete(name) { const key = name.toLowerCase(); this.sorted = undefined; if (key === 'set-cookie') this.cookies = []; this.map.delete(key); }
  get(name) { return this.map.get(name.toLowerCase())?.value ?? null; }
  has(name) { return this.map.has(name.toLowerCase()); }
  /** [name, value] by name; each cookie is an entry of its own. */
  entries() {
    return (this.sorted ??= [...this.map.keys()].sort().flatMap((k) => (k === 'set-cookie' ? this.cookies.map((c) => [k, c]) : [[k, this.map.get(k).value]])));
  }
  /** As they go on the wire, in the order given: name, value, name, value ... */
  raw() { const out = []; for (const [k, { name, value }] of this.map) { if (k === 'set-cookie') for (const c of this.cookies) out.push(name, c); else out.push(name, value); } return out; }
}

let listOf, guardOf, isHeaders, makeHeaders;
class Headers {
  #list = new HeaderList();
  #guard = 'none';
  static {
    markClass((o) => #list in o);
    listOf = (h) => { if (h === null || typeof h !== 'object' || !(#list in h)) throw wrongThis(); return h.#list; };
    guardOf = (h) => h.#guard;
    isHeaders = (h) => #list in h;
    makeHeaders = (list, guard) => { const h = new Headers(); h.#list = list; h.#guard = guard; return h; };
  }
  constructor(init = undefined) { if (init !== undefined) fill(this, init); }
  append(name, value) {
    const list = listOf(this);
    needArgs('Headers.append', arguments.length, 2);
    append(this, list, isPlain(name) ? name : byteString('Headers.append', name, 'name'), isPlain(value) ? value : byteString('Headers.append', value, 'value'));
  }
  delete(name) {
    const list = listOf(this);
    needArgs('Headers.delete', arguments.length, 1);
    name = validName(byteString('Headers.delete', name, 'name'), 'Headers.delete');
    writable(this);
    list.delete(name);
  }
  get(name) { const list = listOf(this); needArgs('Headers.get', arguments.length, 1); return list.get(validName(isPlain(name) ? name : byteString('Headers.get', name, 'name'), 'Headers.get')); }
  has(name) { const list = listOf(this); needArgs('Headers.has', arguments.length, 1); return list.has(validName(isPlain(name) ? name : byteString('Headers.has', name, 'name'), 'Headers.has')); }
  set(name, value) {
    const list = listOf(this);
    needArgs('Headers.set', arguments.length, 2);
    name = validName(isPlain(name) ? name : byteString('Headers.set', name, 'name'), 'Headers.set');
    value = validValue(isPlain(value) ? value : byteString('Headers.set', value, 'value'), 'Headers.set');
    writable(this);
    list.set(name, value);
  }
  getSetCookie() { return listOf(this).cookies.slice(); }
  [customInspectSymbol](depth, options) { return show('Headers', Object.fromEntries([...listOf(this).map.values()].map(({ name, value }) => [name, value])), depth, options); }
}
makeIterable(Headers, (h) => listOf(h).entries());
const usualEntries = Headers.prototype.entries;
expose(Headers, 'append', 'delete', 'get', 'has', 'set', 'getSetCookie');

function validName(name, where) { if (!token.test(name)) throw fail(where, `"${name}" is an invalid header name.`); return name; }
function validValue(value, where) {
  if (isPlain(value)) return value;
  value = trimOf(value, '\t\n\r ');
  if (/[\0\n\r]/.test(value)) throw fail(where, `"${value}" is an invalid header value.`);
  return value;
}
const writable = (headers) => { if (guardOf(headers) === 'immutable') throw new TypeError('immutable'); };
function append(headers, list, name, value) {
  value = validValue(value, 'Headers.append');
  validName(name, 'Headers.append');
  writable(headers);
  list.append(name, value);
}
/** Adds what a HeadersInit gives: another Headers, pairs, or a record. */
function fill(headers, init) {
  const list = listOf(headers), where = 'Headers constructor';
  if (init === null || (typeof init !== 'object' && typeof init !== 'function')) throw fail(where, 'Argument 1 could not be converted to one of: sequence<sequence<ByteString>>, record<ByteString, ByteString>.');
  const method = init[Symbol.iterator];
  if (method === undefined || method === null) {
    const all = !require('util/types').isProxy(init); // undici takes hidden members as well, but not of a Proxy
    for (const key of Reflect.ownKeys(init)) {
      if (!all && !Reflect.getOwnPropertyDescriptor(init, key)?.enumerable) continue;
      const name = isPlain(key) ? key : byteString(where, key, `Key ${shown(key)} in init`), value = init[key];
      append(headers, list, name, isPlain(value) ? value : byteString(where, value, `init[${shown(key)}]`));
    }
    return;
  }
  if (typeof method !== 'function') throw fail(where, 'init is not iterable.');
  if (method === usualEntries && isHeaders(init)) {
    // others of ours that go through their entries as usual: these are sound already
    for (const [name, value] of listOf(init).entries()) append(headers, list, name, value);
    return;
  }
  const pairs = [];
  for (const pair of init) {
    const what = `init[${pairs.length}]`;
    if (pair === null || (typeof pair !== 'object' && typeof pair !== 'function')) throw fail(where, `${what} (${shown(pair)}) is not iterable.`);
    if (typeof pair[Symbol.iterator] !== 'function') throw fail(where, `${what} is not iterable.`);
    const items = Array.from(pair, (v, i) => byteString(where, v, `${what}[${i}]`));
    if (items.length !== 2) throw fail(where, `expected name/value pair to be length 2, found ${items.length}.`);
    pairs.push(items);
  }
  for (const [name, value] of pairs) append(headers, list, name, value);
}

module.exports = { Headers, HeaderList, makeHeaders: (list, guard) => makeHeaders(list, guard), headerListOf: (h) => listOf(h), fill, token, fail, wrongThis, needArgs, toInteger, toDictionary, byteString, domString, shown, show, expose, makeIterable };
