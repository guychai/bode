'use strict';
// What reads a source to its end (bytes, text, arrayBuffer, array, dump), and tap, merge and ondrain.
const { codes: { ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateFunction } = require('internal/validators');
const { isAnyArrayBuffer, isSharedArrayBuffer } = require('util/types');
const { toStreamable, toAsyncStreamable, drainableProtocol, nullOnce, noop, end, item, handled, Deque, convert, readOptions, signalField, Entry, concat, sizeOf, protocolOf, Serial, closeIterator } = require('internal/streams/iter/common');
const { from, fromSync, isSyncIterable, isAsyncIterable } = require('internal/streams/iter/from');
const { consume } = require('internal/streams/iter/pull');

const limitField = ['limit', convert.limit];
const encodingField = ['encoding', convert.string, 'utf-8'];

/** Gathers chunks, up to `limit` bytes. */
class Collector {
  #chunks = []; #sizes = []; #total = 0; #limit; #keep;
  constructor(limit = Infinity, keep = true) { this.#limit = limit; this.#keep = keep; }
  add = (batch) => {
    for (const chunk of batch) {
      const size = sizeOf(chunk);
      if (this.#keep) { this.#chunks.push(chunk); this.#sizes.push(size); }
      this.#total += size;
      if (this.#total > this.#limit) throw new ERR_OUT_OF_RANGE('totalBytes', `<= ${this.#limit}`, this.#total);
    }
  };
  /** The chunks, all as long as they were when they came. */
  finish() {
    for (let i = 0; i < this.#chunks.length; i++) if (sizeOf(this.#chunks[i]) !== this.#sizes[i]) Entry.changed();
    return this.#chunks;
  }
}

/** Makes the asynchronous and the synchronous form of a consumer from what it does with the chunks and options. */
function consumer(finish, { fields = [], check, keep = true } = {}) {
  return {
    async async(source, options) {
      options = readOptions(options, [limitField, signalField, ...fields]);
      check?.(options);
      const { signal } = options;
      signal?.throwIfAborted();
      const all = new Collector(options.limit, keep);
      await consume(from(source)[Symbol.asyncIterator](), signal, all.add);
      return finish(all.finish(), options);
    },
    sync(source, options) {
      options = readOptions(options, [limitField, ...fields]);
      check?.(options);
      const all = new Collector(options.limit, keep);
      for (const batch of fromSync(source)) all.add(batch);
      return finish(all.finish(), options);
    },
  };
}
const bytes = consumer(concat);
const array = consumer((chunks) => chunks);
const arrayBuffer = consumer((chunks) => {
  const data = concat(chunks);
  const { buffer, byteOffset, byteLength } = data;
  if (isSharedArrayBuffer(buffer)) return new Uint8Array(data).buffer;
  return byteOffset === 0 && byteLength === buffer.byteLength ? buffer : buffer.slice(byteOffset, byteOffset + byteLength);
});
const text = consumer((chunks, { encoding }) => new TextDecoder(encoding, { __proto__: null, fatal: true }).decode(concat(chunks)), {
  fields: [encodingField],
  check({ encoding }) { try { new TextDecoder(encoding); } catch { throw new ERR_INVALID_ARG_VALUE.RangeError('options.encoding', encoding); } },
});
const dump = consumer(noop, { keep: false });

function tap(callback) {
  validateFunction(callback, 'callback');
  return async (chunks, options) => { await callback(chunks, options); return chunks; };
}
function tapSync(callback) {
  validateFunction(callback, 'callback');
  return (chunks) => { callback(chunks); return chunks; };
}
function ondrain(drainable) {
  if (drainable === null || typeof drainable !== 'object') return null;
  const method = protocolOf(drainable, drainableProtocol);
  return method === undefined ? null : Reflect.apply(method, drainable, []);
}

// ---- merge ----

const isOptions = (v) => v !== null && typeof v === 'object' && !ArrayBuffer.isView(v) && !isAnyArrayBuffer(v) && typeof v[toStreamable] !== 'function' && typeof v[toAsyncStreamable] !== 'function' && !isAsyncIterable(v) && !isSyncIterable(v);

/** The batches of all sources, as they come. */
async function* mergeAll(sources, signal) {
  signal?.throwIfAborted();
  const ready = new Deque(); // { it, value } or { failed, reason }
  const reading = new Set();
  let active = sources.length;
  let wake = noop;
  let stopped = false;
  const read = (it) => {
    reading.add(it);
    const settled = (entry) => { reading.delete(it); if (stopped) return; if (entry === null) active--; else ready.push(entry); wake(); };
    it.next().then((r) => settled(r.done ? null : { it, value: r.value }), (reason) => settled({ it: null, reason }));
  };
  const onAbort = () => wake();
  signal?.addEventListener('abort', onAbort, nullOnce);
  const its = [];
  let failed = false; let error;
  try {
    for (const source of sources) { const it = source[Symbol.asyncIterator](); its.push(it); read(it); }
    while (active > 0 || ready.length > 0) {
      signal?.throwIfAborted();
      if (ready.length === 0) { await new Promise((resolve) => { wake = resolve; }); continue; }
      while (ready.length > 0) {
        const { it, value, reason } = ready.shift();
        if (it === null) throw reason;
        yield value;
        read(it);
      }
    }
  } catch (err) { failed = true; error = err; } finally {
    stopped = true;
    signal?.removeEventListener('abort', onAbort);
    let closeFailed = false; let closeError;
    await Promise.all(its.map(async (it) => {
      if (typeof it.return !== 'function') return;
      try { const closed = it.return(); if (reading.has(it)) handled(Promise.resolve(closed)); else await closed; } catch (err) { if (!closeFailed) { closeFailed = true; closeError = err; } }
    }));
    if (closeFailed) throw failed ? new SuppressedError(error, closeError) : closeError;
    if (failed) throw error;
  }
}

/** One source of merge(): read as it is, but closed only after the read under way. */
function lone(source) {
  let it = null; let last = null; let closing = null;
  const close = (quiet) => (closing ??= it === null ? Promise.resolve() : (last ?? Promise.resolve()).then(noop, noop).then(() => closeIterator(it, quiet)));
  return {
    __proto__: null,
    next() {
      if (closing !== null) return closing.then(() => end(), () => end());
      try { it ??= source[Symbol.asyncIterator](); last = Promise.resolve(it.next()); } catch (err) { closing = handled(Promise.reject(err)); return closing; }
      return last;
    },
    return: (value) => { const closed = handled(close(false)); return closed.then(() => end(value)); },
    throw: (err) => close(true).then(() => { throw err; }, () => { throw err; }),
    [Symbol.asyncIterator]() { return this; },
  };
}

/** `source`, given up as soon as `signal` aborts. */
function abortable(source, signal) {
  const serial = new Serial();
  let it = null; let state = 'new'; let interrupt = null;
  const finish = () => { state = 'done'; signal.removeEventListener('abort', onAbort); };
  function onAbort() {
    const reject = interrupt;
    if (reject === null) return;
    interrupt = null;
    finish();
    closeIterator(it, true);
    reject(signal.reason);
  }
  const failed = async (err) => { if (state === 'open') { finish(); if (signal.aborted) closeIterator(it, true); else await closeIterator(it, false); } throw err; };
  const next = () => {
    if (state === 'done') return end();
    if (signal.aborted) return failed(signal.reason);
    if (state === 'new') {
      try { it = source[Symbol.asyncIterator](); } catch (err) { state = 'done'; throw err; }
      state = 'open';
      signal.addEventListener('abort', onAbort);
    }
    return new Promise((resolve, reject) => {
      interrupt = reject;
      const settle = (how) => (value) => { if (interrupt === reject) { interrupt = null; how(value); } };
      const fail = (err) => failed(err).catch(reject);
      try {
        Promise.resolve(it.next()).then(settle((r) => {
          try {
            const { done, value } = r;
            if (done) { finish(); resolve(end()); return; }
            signal.throwIfAborted();
            resolve(item(value));
          } catch (err) { fail(err); }
        }), settle(fail));
      } catch (err) { interrupt = null; fail(err); }
    });
  };
  const close = (then) => {
    if (state !== 'open') { state = 'done'; return then(); }
    finish();
    return closeIterator(it, false).then(then);
  };
  return {
    __proto__: null,
    next: () => serial.run(next),
    return: (value) => serial.run(() => close(() => end(value))),
    throw: (err) => serial.run(() => failed(err).finally(() => { state = 'done'; })),
    [Symbol.asyncIterator]() { return this; },
  };
}

function merge(...args) {
  const options = args.length > 0 && isOptions(args[args.length - 1]) ? args.pop() : undefined;
  const { signal } = readOptions(options, [signalField]);
  const sources = args.map((source) => from(source));
  if (sources.length !== 1) return { __proto__: null, [Symbol.asyncIterator]: () => mergeAll(sources, signal) };
  return {
    __proto__: null,
    [Symbol.asyncIterator]() {
      if (signal === undefined) return lone(sources[0]);
      return isAsyncIterable(args[0]) ? from(abortable(args[0], signal))[Symbol.asyncIterator]() : abortable(sources[0], signal);
    },
  };
}

module.exports = {
  bytes: bytes.async, bytesSync: bytes.sync, text: text.async, textSync: text.sync, arrayBuffer: arrayBuffer.async, arrayBufferSync: arrayBuffer.sync,
  array: array.async, arraySync: array.sync, dump: dump.async, dumpSync: dump.sync, tap, tapSync, merge, ondrain,
};
