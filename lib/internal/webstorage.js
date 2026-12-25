'use strict';
// Web Storage: sessionStorage in memory, localStorage in an SQLite file laid out as Node's.
//
// A Storage is a proxy that says not to be one (sys.sqliteOpaque): names that neither the object nor
// its prototypes have are items. Items are listed in the order of the bytes of their UTF-16 names,
// which is the order in which Node's table gives them.
const { getOption } = require('internal/options');

const kMaxSize = 10 * 1024 * 1024;
/** Memory a string takes in UTF-16. */
const sizeOf = (s) => s.length * 2;
const swapped = (unit) => ((unit & 0xff) << 8) | (unit >> 8);
/** Compares strings by their bytes in UTF-16LE. */
function compareBytes(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a.charCodeAt(i) !== b.charCodeAt(i)) return swapped(a.charCodeAt(i)) - swapped(b.charCodeAt(i));
  return a.length - b.length;
}
function quotaExceeded() {
  const { QuotaExceededError } = require('internal/quota_exceeded');
  return new QuotaExceededError('Setting the value exceeded the quota');
}

class MemoryStore {
  #items = new Map(); #size = 0; #sorted;
  length() { return this.#items.size; }
  keys() { return (this.#sorted ??= [...this.#items.keys()].sort(compareBytes)); }
  get(key) { return this.#items.get(key); }
  has(key) { return this.#items.has(key); }
  set(key, value) {
    const old = this.#items.get(key);
    const size = this.#size + sizeOf(value) + (old === undefined ? sizeOf(key) : -sizeOf(old));
    if (size > kMaxSize) throw quotaExceeded();
    this.#size = size;
    this.#items.set(key, value);
    if (old === undefined) this.#sorted = undefined;
  }
  remove(key) {
    const old = this.#items.get(key);
    if (old === undefined) return;
    this.#size -= sizeOf(key) + sizeOf(old);
    this.#items.delete(key);
    this.#sorted = undefined;
  }
  clear() { this.#items.clear(); this.#size = 0; this.#sorted = undefined; }
}

const stores = new WeakMap(); // Storage -> its store
function storeOf(storage) {
  const store = stores.get(storage);
  if (store === undefined) throw new TypeError('Illegal invocation');
  return store;
}
function need(count, args, method) {
  if (args.length >= count) return;
  const err = new TypeError(`Failed to execute '${method}' on 'Storage': ${count} argument${count === 1 ? '' : 's'} required`);
  err.code = 'ERR_MISSING_ARGS';
  throw err;
}

function Storage() {
  const err = new Error('Illegal constructor');
  err.code = 'ERR_ILLEGAL_CONSTRUCTOR';
  throw err;
}
Object.defineProperty(Storage.prototype, 'length', { __proto__: null, get: (0, function() { return storeOf(this).length(); }), enumerable: true, configurable: false });
{
  const methods = {
    clear() { change(storeOf(this), 'clear'); },
    getItem() { const store = storeOf(this); need(1, arguments, 'getItem'); return store.get(`${arguments[0]}`) ?? null; },
    key() {
      const store = storeOf(this);
      need(1, arguments, 'key');
      const n = Number(arguments[0]) | 0; // a "long" of Web IDL, more or less
      return n < 0 ? null : store.keys()[n] ?? null;
    },
    removeItem() { const store = storeOf(this); need(1, arguments, 'removeItem'); change(store, 'remove', `${arguments[0]}`); },
    setItem() { const store = storeOf(this); need(2, arguments, 'setItem'); change(store, 'set', `${arguments[0]}`, `${arguments[1]}`); },
  };
  for (const name of Object.keys(methods)) Object.defineProperty(Storage.prototype, name, { __proto__: null, value: methods[name], writable: true, enumerable: true, configurable: true });
}
// `constructor` comes last, as in an interface made by V8
delete Storage.prototype.constructor;
Object.defineProperty(Storage.prototype, 'constructor', { __proto__: null, value: Storage, writable: true, enumerable: false, configurable: true });

/** The item a property name stands for: nothing if the object or its prototypes have such a property. */
const itemOf = (target, store, key) => (typeof key === 'symbol' || key in target ? undefined : store.get(key));
/** The inspector hears of changes: `report(isLocalStorage, event, details)`. */
const events = { report: undefined };
/** Changes to a store go through here. */
function change(store, method, key, value) {
  if (events.report === undefined) { store[method](key, value); return; }
  const local = !(store instanceof MemoryStore), oldValue = method === 'set' ? store.get(key) ?? undefined : undefined;
  store[method](key, value);
  if (method === 'clear') events.report(local, 'domStorageItemsCleared', {});
  else if (method === 'remove') events.report(local, 'domStorageItemRemoved', { key });
  else if (oldValue === undefined) events.report(local, 'domStorageItemAdded', { key, newValue: value });
  else events.report(local, 'domStorageItemUpdated', { key, oldValue, newValue: value });
}
function makeStorage(store) {
  const target = Object.create(Storage.prototype);
  const storage = new Proxy(target, {
    __proto__: null,
    get: (t, key, receiver) => itemOf(t, store, key) ?? Reflect.get(t, key, receiver),
    set(t, key, value, receiver) {
      // an object that only inherits from the storage gets a property of its own
      if (receiver !== storage) return Reflect.defineProperty(receiver, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
      if (typeof key === 'symbol') return Reflect.set(t, key, value);
      change(store, 'set', key, `${value}`);
      return true;
    },
    has: (t, key) => key in t || itemOf(t, store, key) !== undefined,
    deleteProperty(t, key) {
      if (typeof key === 'symbol') return Reflect.deleteProperty(t, key);
      change(store, 'remove', key);
      return true;
    },
    defineProperty(t, key, descriptor) {
      if (typeof key === 'symbol') return Reflect.defineProperty(t, key, { ...descriptor, configurable: true }); // as in Node, it can always be deleted
      if ('value' in descriptor) change(store, 'set', key, `${descriptor.value}`);
      return true;
    },
    getOwnPropertyDescriptor(t, key) {
      if (typeof key === 'symbol') return Reflect.getOwnPropertyDescriptor(t, key);
      const value = itemOf(t, store, key);
      return value === undefined ? undefined : { value, writable: true, enumerable: true, configurable: true };
    },
    ownKeys: () => [...store.keys()],
    preventExtensions: () => false,
  });
  stores.set(storage, store);
  sys.sqliteOpaque(storage);
  return storage;
}

let localStorage, sessionStorage, warned = false;
module.exports = {
  Storage,
  get localStorage() {
    if (localStorage !== undefined) return localStorage;
    const file = getOption('--localstorage-file') ?? '';
    if (file !== '') return (localStorage = makeStorage(new (require('internal/sqlite_storage').FileStore)(file)));
    if (!warned) process.emitWarning('localStorage is not available because --localstorage-file was not provided.', 'ExperimentalWarning');
    warned = true;
    return undefined;
  },
  get sessionStorage() { return (sessionStorage ??= makeStorage(new MemoryStore())); },
  events, compareBytes, kMaxSize, quotaExceeded,
};
