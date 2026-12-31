// NODE_OPTIONS=--require=…/count.cjs COUNT_DIR=… : counts how often a program calls built-in functions (not what the library calls itself), into files there
'use strict';
const fs = require('fs'), path = require('path'), { apply, construct, ownKeys, getOwnPropertyDescriptor, defineProperty, get } = Reflect, dir = process.env.COUNT_DIR;
if (dir) {
  const counts = Object.create(null), append = fs.appendFileSync, join = path.join, stringify = JSON.stringify, keys = Object.keys;
  const wrap = (o, k, name) => {
    const d = getOwnPropertyDescriptor(o, k);
    if (!d || typeof d.value !== 'function' || !d.configurable || k === 'constructor' || typeof k !== 'string') return;
    const f = d.value, c = counts[name + k] = [0, 0], list = name === 'array/';
    if (/^[A-Z]/.test(k)) return;
    const w = { [k](...a) { c[0]++; if (list) c[1] += this?.length >>> 0; return new.target ? construct(f, a) : apply(f, this, a); } }[k];
    for (const p of ownKeys(f)) { const e = getOwnPropertyDescriptor(f, p); if (getOwnPropertyDescriptor(w, p)?.configurable !== false) defineProperty(w, p, e); }
    defineProperty(o, k, { ...d, value: w });
  };
  const all = (o, name) => { for (const k of ownKeys(o)) if (typeof k === 'string') wrap(o, k, name); };
  const M = { fs, path, util: require('util'), url: require('url'), crypto: require('crypto'), querystring: require('querystring'), assert: require('assert') };
  const P = { array: Array, map: Map, set: Set, weakmap: WeakMap, weakset: WeakSet, date: Date, number: Number, bigint: BigInt, buffer: Buffer, params: URLSearchParams, decoder: TextDecoder, encoder: TextEncoder, events: require('events'), promise: Promise, object: Object, error: Error, target: EventTarget, hash: M.crypto.Hash, bytes: Object.getPrototypeOf(Uint8Array) };
  for (const [n, C] of Object.entries(P)) { all(C.prototype, n + '/'); if (n !== 'events' && n !== 'hash') all(C, n + '.'); }
  for (const [n, o] of Object.entries({ json: JSON, reflect: Reflect, math: Math, process, performance, global: globalThis, 'fs.promises': fs.promises, 'util.types': M.util.types, ...M })) if (n !== 'global') all(o, n + '.');
  for (const k of ['parseInt', 'parseFloat', 'encodeURIComponent', 'decodeURIComponent', 'structuredClone', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setImmediate', 'atob', 'btoa', 'isNaN']) wrap(globalThis, k, 'global.');
  for (const k of ['Map', 'Set', 'WeakMap', 'Date', 'URL', 'URLSearchParams', 'TextDecoder', 'Proxy', 'EventTarget', 'AbortController', 'Error', 'Promise']) {
    const C = globalThis[k], c = counts['new ' + k] = [0, 0], filled = counts['new ' + k + ', filled'] = [0, 0];
    const p = new Proxy(C, { construct(t, a, n) { (a[0] == null ? c : filled)[0]++; if (a[0]?.length) filled[1] += a[0].length; return construct(t, a, n === p ? C : n); } });
    globalThis[k] = p;
  }
  require('module').syncBuiltinESMExports();
  process.on('exit', () => {
    const r = {};
    for (const k of keys(counts)) if (counts[k][0] > 0) r[k] = counts[k];
    append(join(dir, 'counts.jsonl'), stringify({ what: (process.argv[1] ?? '-').split('/').slice(-3).join('/'), cpu: process.cpuUsage().user, r }) + '\n');
  });
}
