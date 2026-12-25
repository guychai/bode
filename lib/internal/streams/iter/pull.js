'use strict';
// pull() and pipeTo(): sources through transforms, to a reader or into a writer. A transform is a function
// from batch to batch (called with null at the end), or an object whose transform() maps a whole source.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { isPromise, isUint8Array } = require('util/types');
const DOMException = require('internal/domexception');
const { abortSignal } = require('internal/abort_controller');
const { nullOnce, end, item, handled, isObject, Serial, convert, readOptions, signalField, Entry, Stateful, splitArgs, checkTransforms, asTransform, onAborted, closeIterator, badResult } = require('internal/streams/iter/common');
const { from, fromSync, chunkOf, isBatch, isSyncIterable, isAsyncIterable, kReadNow } = require('internal/streams/iter/from');

const chunkKinds = ['Uint8Array', 'string', 'ArrayBuffer', 'ArrayBufferView', 'Iterable'];
const resultKinds = ['null', 'Uint8Array', 'string', 'ArrayBuffer', 'ArrayBufferView', 'Array', 'Iterable'];

// ---- what transforms return ----

function collectSync(value, out) {
  const chunk = chunkOf(value);
  if (chunk !== undefined) out.push(chunk);
  else if (isSyncIterable(value)) for (const v of value) collectSync(v, out);
  else throw new ERR_INVALID_ARG_TYPE('value', chunkKinds, value);
  return out;
}
async function collect(value, out) {
  if (chunkOf(value) === undefined && isAsyncIterable(value)) for await (const v of value) await collect(v, out);
  else if (chunkOf(value) !== undefined || isSyncIterable(value)) collectSync(value, out);
  else throw new ERR_INVALID_ARG_TYPE('value', [...chunkKinds, 'AsyncIterable'], value);
  return out;
}
/** The batch in the result of a transform function, null for nothing, undefined if it is none of the kinds that can be told at once. */
function plainBatch(result) {
  if (result === null) return null;
  if (isBatch(result)) return result.length > 0 ? result : null;
  const chunk = chunkOf(result);
  return chunk === undefined ? undefined : [chunk];
}
const filled = (batch) => (batch.length > 0 ? batch : null);
function batchSync(result) {
  const batch = plainBatch(result);
  if (batch !== undefined) return batch;
  if (isSyncIterable(result)) return filled(collectSync(result, []));
  throw new ERR_INVALID_ARG_TYPE('result', resultKinds, result);
}
async function batchLater(result) {
  while (isPromise(result)) result = await result;
  const batch = plainBatch(result);
  if (batch !== undefined) return batch;
  if (isAsyncIterable(result)) return filled(await collect(result, []));
  if (isSyncIterable(result)) return filled(collectSync(result, []));
  throw new ERR_INVALID_ARG_TYPE('result', [...resultKinds, 'AsyncIterable', 'Promise'], result);
}

/** Splits transforms into runs of functions and single objects. */
function stages(transforms) {
  const out = [];
  for (const t of transforms) {
    if (t instanceof Stateful) out.push(t);
    else if (Array.isArray(out.at(-1))) out.at(-1).push(t);
    else out.push([t]);
  }
  return out;
}

// ---- synchronous pipelines ----

function* functionsSync(source, run) {
  for (const chunks of source) {
    let batch = chunks;
    for (let i = 0; i < run.length && batch !== null; i++) batch = batchSync(run[i](batch));
    if (batch !== null) yield batch;
  }
  // The end: every function gets what the ones before it still gave, then null.
  let rest = [];
  for (const f of run) rest = [...rest.map((batch) => batchSync(f(batch))), batchSync(f(null))].filter((batch) => batch !== null);
  yield* rest;
}
function* withNullSync(source) { yield* source; yield null; }
function* objectSync(source, { transform, receiver }) {
  for (const value of Reflect.apply(transform, receiver, [withNullSync(source)])) {
    const batch = value === null ? null : filled(collectSync(value, []));
    if (batch !== null) yield batch;
  }
}
const pipelineSync = (source, transforms) => stages(transforms).reduce((s, stage) => (Array.isArray(stage) ? functionsSync(s, stage) : objectSync(s, stage)), source);

// ---- asynchronous pipelines ----

/** Whether a pipeline was given up, and why. Its signal is made only when a transform asks for it. */
class Abort {
  aborted = false; reason = undefined; #controller = null;
  get signal() {
    if (this.#controller === null) {
      this.#controller = new AbortController();
      if (this.aborted) abortSignal(this.#controller.signal, this.reason);
    }
    return this.#controller.signal;
  }
  abort(reason) {
    if (this.aborted) return;
    this.aborted = true;
    this.reason = reason;
    if (this.#controller !== null) abortSignal(this.#controller.signal, reason);
  }
  check() { if (this.aborted) throw this.reason; }
}
class TransformOptions {
  constructor(abort) {
    const set = (value) => { Object.defineProperty(this, 'signal', { __proto__: null, configurable: true, enumerable: true, writable: true, value }); return value; };
    Object.defineProperty(this, 'signal', { __proto__: null, configurable: true, enumerable: true, get: () => set(abort.signal), set });
  }
}
Object.freeze(Object.setPrototypeOf(TransformOptions.prototype, null));

async function* functions(source, run, abort) {
  const options = run.map(() => new TransformOptions(abort));
  const apply = (i, batch) => {
    const result = run[i](batch, options[i]);
    return (isPromise(result) ? undefined : plainBatch(result)) ?? (result === null ? null : batchLater(result));
  };
  for await (const chunks of source) {
    let batch = chunks;
    for (let i = 0; i < run.length && batch !== null; i++) {
      batch = apply(i, batch);
      if (isPromise(batch)) batch = await batch;
    }
    if (batch !== null) yield batch;
  }
  let rest = [];
  for (let i = 0; i < run.length; i++) {
    const next = [];
    for (const batch of [...rest, null]) {
      const out = await apply(i, batch);
      if (out !== null) next.push(out);
    }
    rest = next;
  }
  yield* rest;
}
async function* withNull(source) { yield* source; yield null; }
async function* object(source, { transform, receiver, trusted }, abort) {
  for await (const value of Reflect.apply(transform, receiver, [trusted ? source : withNull(source), new TransformOptions(abort)])) {
    if (value === null) continue;
    const batch = isBatch(value) ? value : isUint8Array(value) ? [value] : await collect(value, []);
    if (batch.length > 0) yield batch;
  }
  if (trusted) abort.check();
}

/** The source of a pipeline: stops when that is aborted, and is closed once. */
class Guard {
  #source; #abort; #iterator = null; #closed = false;
  constructor(source, abort) { this.#source = source; this.#abort = abort; }
  [Symbol.asyncIterator]() { return this; }
  async next() {
    this.#abort.check();
    if (this.#closed) return end();
    this.#iterator ??= this.#source[Symbol.asyncIterator]();
    return this.#iterator.next();
  }
  async return(value) {
    const it = this.#iterator;
    if (this.#closed || it === null) { this.#closed = true; return end(value); }
    this.#closed = true;
    return typeof it.return === 'function' ? it.return(value) : end(value);
  }
  async throw(err) { await this.return(); throw err; }
}

/** The iterator over `source` through `transforms`. Giving it up, by return(), throw() or `signal`, also ends a read under way. */
function pipeline(source, transforms, signal) {
  const serial = new Serial();
  const abort = new Abort();
  const guard = new Guard(source, abort);
  let state = 'new'; let iterator; let interrupt = null;
  let aborted = false; // by the signal, before the end
  const settled = () => { state = 'done'; signal?.removeEventListener('abort', onAbort); };
  const giveUp = (reason, closeAll) => {
    settled();
    abort.abort(reason);
    const reject = interrupt;
    interrupt = null;
    queueMicrotask(() => {
      closeIterator(guard, true);
      reject?.(reason);
      if (closeAll && iterator !== guard) closeIterator(iterator, true);
    });
  };
  function onAbort() { if (state !== 'done') { aborted = true; giveUp(signal.reason, true); } }
  const stop = (reason) => {
    if (state !== 'open') return;
    if (interrupt === null) { abort.abort(reason); return; }
    giveUp(reason, false);
    state = 'open'; // the transforms are still to be closed
  };
  const next = () => {
    if (state === 'new' && signal?.aborted) aborted = true;
    if (aborted) throw signal.reason;
    if (state === 'done') return end();
    if (state === 'new') {
      state = 'open';
      signal?.addEventListener('abort', onAbort, nullOnce);
      iterator = stages(transforms).reduce((s, stage) => (Array.isArray(stage) ? functions(s, stage, abort) : object(s, stage, abort)), guard);
    }
    return new Promise((resolve, reject) => {
      interrupt = reject;
      const failed = (err) => {
        if (interrupt !== reject) return;
        interrupt = null;
        settled();
        abort.abort(err);
        reject(err);
      };
      iterator.next().then(async (r) => {
        if (interrupt !== reject) return;
        if (!isObject(r)) throw badResult('next', r);
        if (abort.aborted) { if (!r.done) await closeIterator(iterator, true); throw abort.reason; }
        interrupt = null;
        if (r.done) settled();
        resolve(r.done ? end() : item(r.value));
      }).catch(failed);
    });
  };
  const close = (quiet, then) => {
    if (state !== 'open') { state = 'done'; return then(); }
    settled();
    return closeIterator(iterator, quiet).then(then);
  };
  return {
    __proto__: null,
    next: () => serial.run(next),
    return(value) { stop(new DOMException('Aborted', 'AbortError')); return serial.run(() => close(false, () => end(value))); },
    throw(err) { stop(err); return serial.run(() => close(true, () => { throw err; })); },
    [Symbol.asyncIterator]() { return this; },
  };
}

function pullSync(source, ...transforms) {
  const normal = fromSync(source);
  transforms = checkTransforms(transforms);
  return { __proto__: null, *[Symbol.iterator]() { yield* pipelineSync(normal, transforms); } };
}

function pull(source, ...args) {
  const { transforms, options } = splitArgs(args);
  const { signal } = readOptions(options, [signalField]);
  const normal = from(source);
  return {
    __proto__: null,
    [Symbol.asyncIterator]: () => (transforms.length === 0 && signal === undefined ? normal[Symbol.asyncIterator]() : pipeline(normal, transforms, signal)),
  };
}

/** pull() for a consumer of push(), broadcast() or share(): that is told at once when the reader stops, even if it never started. */
function pullConsumer(source, transforms, signal) {
  const it = source[Symbol.asyncIterator]();
  let closed = false;
  const close = (method, value) => {
    if (closed) return;
    closed = true;
    signal?.removeEventListener('abort', onAbort);
    handled(it[method](value));
  };
  function onAbort() { close('throw', signal.reason); }
  if (signal?.aborted) {
    onAbort();
    return { __proto__: null, async *[Symbol.asyncIterator]() { throw signal.reason; } };
  }
  const piped = pull({ __proto__: null, [Symbol.asyncIterator]: () => it }, ...transforms, ...(signal === undefined ? [] : [{ __proto__: null, signal }]));
  signal?.addEventListener('abort', onAbort, nullOnce);
  return {
    __proto__: null,
    [Symbol.asyncIterator]() {
      const reader = piped[Symbol.asyncIterator]();
      return {
        __proto__: null,
        next: () => reader.next().then((r) => { if (r.done) close('return'); return r; }, (err) => { close('throw', err); throw err; }),
        return(value) { close('return', value); return reader.return(value); },
        throw(err) { close('throw', err); return reader.throw(err); },
        [Symbol.asyncIterator]() { return this; },
      };
    },
  };
}

// ---- into a writer ----

/** Splits `(...transforms, writer, options?)`; the writer has a method named `method`. */
function splitPipeArgs(args, method) {
  const can = (v) => typeof v?.[method] === 'function';
  let at = args.length - 1;
  if (at >= 0 && asTransform(args[at]) === undefined && !can(args[at])) at--;
  if (at < 0) throw new ERR_INVALID_ARG_VALUE('args', args, 'pipeTo requires a writer argument');
  if (!can(args[at])) throw new ERR_INVALID_ARG_TYPE('writer', `object with a ${method} method`, args[at]);
  return { __proto__: null, transforms: checkTransforms(args.slice(0, at)), writer: args[at], options: args[at + 1] };
}
const pipeFields = [['preventClose', convert.boolean, false], ['preventFail', convert.boolean, false]];
const has = (writer, method) => typeof writer[method] === 'function';
function failWriter(writer, err) { try { writer.fail?.(err); } catch { /* the first error is the one to report */ } }

function pipeToSync(source, ...args) {
  const { transforms, writer, options } = splitPipeArgs(args, 'writeSync');
  const { preventClose, preventFail, failOnIncompleteClose } = readOptions(options, [['failOnIncompleteClose', convert.boolean, false], ...pipeFields]);
  const batches = has(writer, 'writevSync');
  const { endSync } = writer;
  let total = 0;
  let closed = true;
  const accept = (accepted) => { if (accepted === false) throw new ERR_OUT_OF_RANGE('write', 'within byte budget', 'budget exhausted'); };
  const normal = fromSync(source);
  try {
    for (const batch of pipelineSync(normal, transforms)) {
      const entry = new Entry(batch);
      if (batches && batch.length > 1) {
        const accepted = writer.writevSync(entry.read());
        entry.read();
        accept(accepted);
        total += entry.byteLength;
        continue;
      }
      for (let i = 0; i < entry.chunks.length; i++) {
        const accepted = writer.writeSync(entry.at(i));
        entry.at(i);
        accept(accepted);
        total += entry.sizes[i];
      }
    }
    if (!preventClose && typeof endSync === 'function') closed = Reflect.apply(endSync, writer, []) >= 0;
  } catch (err) { if (!preventFail) failWriter(writer, err); throw err; }
  if (!closed) {
    const err = new ERR_INVALID_STATE('Writer could not be closed synchronously');
    if (failOnIncompleteClose && !preventFail) failWriter(writer, err);
    throw err;
  }
  return total;
}

/** Reads `iterator` with `use(batch)`, which may return a promise. Rejects as soon as `signal` aborts, closing the iterator. `eager`: take what a synchronous source has without waiting. */
function consume(iterator, signal, use, eager = true) {
  let aborted = false;
  const readNow = eager ? iterator[kReadNow] : undefined;
  const loop = async () => {
    for (let first = true; ; first = false) {
      if (aborted) return;
      let batch = first ? undefined : readNow?.(); // whoever started this gets a turn before the first batch is out
      if (batch === null) return;
      if (batch === undefined) {
        const r = await iterator.next();
        if (!isObject(r)) throw badResult('next', r);
        if (r.done || aborted) return;
        batch = r.value;
      }
      try {
        const used = use(batch);
        if (used !== undefined) await used;
      } catch (err) { if (!aborted) await closeIterator(iterator, true); throw err; }
    }
  };
  if (signal === undefined) return loop();
  return new Promise((resolve, reject) => {
    const abort = () => {
      aborted = true;
      queueMicrotask(() => { closeIterator(iterator, true); reject(signal.reason); });
    };
    onAborted(signal, abort);
    const settle = (how) => (value) => { if (!aborted) { signal.removeEventListener('abort', abort); how(value); } };
    loop().then(settle(resolve), settle(reject));
  });
}

async function pipeTo(source, ...args) {
  const { transforms, writer, options } = splitPipeArgs(args, 'write');
  const { preventClose, preventFail, signal } = readOptions(options, [...pipeFields, signalField]);
  const passed = signal === undefined ? undefined : { __proto__: null, signal };
  let total = 0;
  try {
    signal?.throwIfAborted();
    const now = has(writer, 'writeSync');
    const batches = has(writer, 'writev');
    const batchesNow = has(writer, 'writevSync');
    /** Writes the chunks from `i` on, without a promise for as long as the writer needs none. */
    const writeEach = (entry, i) => {
      for (; i < entry.chunks.length; i++) {
        if (now) {
          const accepted = writer.writeSync(entry.at(i));
          entry.at(i);
          if (accepted) { total += entry.sizes[i]; continue; }
        }
        const written = writer.write(entry.at(i), passed);
        entry.at(i);
        if (written !== undefined) return Promise.resolve(written).then(() => { entry.at(i); total += entry.sizes[i]; return writeEach(entry, i + 1); });
        total += entry.sizes[i];
      }
    };
    const write = (batch) => {
      const entry = new Entry(batch);
      if (!batches || batch.length === 1) return writeEach(entry, 0);
      const done = () => { entry.read(); total += entry.byteLength; };
      if (batchesNow && writer.writevSync(entry.read())) return done();
      const written = writer.writev(entry.read(), passed);
      return written === undefined ? done() : Promise.resolve(written).then(done);
    };
    const normal = from(source);
    if (transforms.length === 0) await consume(normal[Symbol.asyncIterator](), signal, write);
    else for await (const batch of pipeline(normal, transforms, signal)) { signal?.throwIfAborted(); await write(batch); }
    if (!preventClose && (!has(writer, 'endSync') || writer.endSync() < 0)) await writer.end?.(passed);
  } catch (err) { if (!preventFail) failWriter(writer, err); throw err; }
  return total;
}

module.exports = { pull, pullSync, pullConsumer, pipeTo, pipeToSync, consume };
