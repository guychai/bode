'use strict';
// Asynchronous module hooks: module.register() and --experimental-loader.
//
// The hooks run in a process of their own, like a worker thread (docs/ARCHITECTURE.md, "Module
// hooks"). The program's side sends one request at a time and blocks until the answer is there.
const { codes: { ERR_ASYNC_LOADER_REQUEST_NEVER_SETTLED, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INTERNAL_ASSERTION, ERR_INVALID_RETURN_PROPERTY_VALUE, ERR_INVALID_RETURN_VALUE, ERR_LOADER_CHAIN_INCOMPLETE, ERR_WORKER_UNSERIALIZABLE_ERROR } } = require('internal/errors');
const { validateObject, validateString } = require('internal/validators');
const { kEmptyObject } = require('internal/util');
const { serializeError, deserializeError } = require('internal/error_serdes');
const { getOption } = require('internal/options');
const { triggerUncaughtException } = require('internal/process/task_queues');
const m = require('internal/worker/messaging');
const hooks = require('internal/module_hooks');
const resolver = require('internal/resolve');
const loop = require('internal/loop');

const REQUEST = 'loaderRequest', REPLY = 'loaderReply';

// ---- the program's side

function start() {
  const { control, link } = require('internal/worker').spawnHooksProcess(resolver.hasWorkerCondition());
  let ready = false;
  /** Blocks until the hooks process answers, or ends. */
  function answer() {
    for (;;) {
      const got = m.receive(control);
      if (got === undefined) {
        if (link.ended || link.fd < 0) process.exit(1);
        sys.poll([link.fd, 1], -1);
        continue;
      }
      const [message] = got;
      if (message.type === REPLY) return message;
      react(message);
    }
  }
  let failure;
  function react(message) {
    if (message.type === 'errorMessage') { try { failure = deserializeError(message.error); } catch { failure = new ERR_WORKER_UNSERIALIZABLE_ERROR(); } } else if (message.type === 'couldNotSerializeError') failure = new ERR_WORKER_UNSERIALIZABLE_ERROR();
    else if (message.type === 'exit') {
      if (failure !== undefined) triggerUncaughtException(failure, false);
      process.exit(message.code);
    }
  }
  control.on('message', react);
  m.setRef(control, false);
  function open({ status, body }) {
    if (status === 'never') throw new ERR_ASYNC_LOADER_REQUEST_NEVER_SETTLED();
    if (status !== 'error') return body;
    if (!body.object) throw body.value;
    if (body.serialized === undefined) throw new ERR_WORKER_UNSERIALIZABLE_ERROR();
    throw deserializeError(body.serialized);
  }
  const wait = () => { if (!ready) { ready = true; open(answer()); } };
  function request(method, args, transferList) {
    wait();
    control.postMessage({ type: REQUEST, method, args }, transferList);
    link.flushNow(60000);
    return open(answer());
  }
  return {
    wait,
    register: (...args) => request('register', args.slice(0, 3), args[3]),
    resolveSync: (specifier, parentURL, attributes) => request('resolve', [specifier, parentURL, { ...attributes }]),
    loadSync(url, { format, importAttributes }) {
      const result = request('load', [url, { format, importAttributes: { ...importAttributes } }]);
      if (ArrayBuffer.isView(result.source)) result.source = Buffer.from(result.source.buffer, result.source.byteOffset, result.source.byteLength);
      return result;
    },
  };
}

// ---- the side of the hooks

let warnedAssertions = false, warnedPreload = false;
function warnAssertions() {
  if (warnedAssertions) return;
  warnedAssertions = true;
  process.emitWarning('Use `importAttributes` instead of `importAssertions`', 'ExperimentalWarning');
}
/** Gives a context the old name of importAttributes. */
const withAssertions = (context) => Object.defineProperty(context, 'importAssertions', {
  __proto__: null, configurable: true,
  get() { warnAssertions(); return this.importAttributes; },
  set(value) { warnAssertions(); this.importAttributes = value; },
});

const checked = new Set(); // URLs known to be valid
const isURL = (url) => { if (checked.has(url)) return true; if (!URL.canParse(url)) return false; checked.add(url); return true; };
function checkObject(who, output) { if (typeof output !== 'object' || output === null) throw new ERR_INVALID_RETURN_VALUE('an object', who, output); }

/** The next<Hook> function that runs `link` of a chain. */
function nextHook(link, meta, checkArgument) {
  const { fn, url, next } = link, { name } = meta;
  const label = `next${name[0].toUpperCase()}${name.slice(1)}`;
  const onwards = next ? nextHook(next, meta, checkArgument) : () => { throw new ERR_INTERNAL_ASSERTION(`ESM custom loader '${name}' advanced beyond the end of the chain.`); };
  return Object.defineProperty(async (arg = undefined, context) => {
    meta.who = `${url} '${name}'`;
    const step = `${meta.who} hook's ${label}()`;
    checkArgument(step, arg);
    if (context) { validateObject(context, `${step} context`); Object.assign(meta.context, context); }
    if (!next) meta.finished = true;
    const output = await fn(arg, meta.context, onwards);
    checkObject(step, output);
    if (output.shortCircuit === true) meta.finished = true;
    return output;
  }, 'name', { __proto__: null, value: label });
}
async function runChain(name, link, argument, context, checkArgument) {
  const meta = { name, context, who: '', finished: false };
  const output = await nextHook(link, meta, checkArgument)(argument, withAssertions(context));
  checkObject(meta.who, output);
  if (output.shortCircuit === true) meta.finished = true;
  if (!meta.finished) throw new ERR_LOADER_CHAIN_INCOMPLETE(meta.who);
  return { output, who: meta.who };
}

class Chains {
  isHooksProcess = true;
  #resolve = { fn: resolver.defaultResolve, url: 'node:internal/modules/esm/resolve' };
  #load = { fn: (url, context) => require('internal/modules/esm/loader').defaultLoad(url, context, true), url: 'node:internal/modules/esm/load' };

  async register(url, parentURL, data) {
    const { globalPreload, initialize, resolve, load } = await require('internal/modules/esm/loader').importModule(url, parentURL);
    if (!initialize && globalPreload && !warnedPreload) {
      warnedPreload = true;
      process.emitWarning('`globalPreload` has been removed; use `initialize` instead.', 'UnsupportedWarning');
    }
    if (resolve) this.#resolve = { fn: resolve, url, next: this.#resolve };
    if (load) this.#load = { fn: load, url, next: this.#load };
    await initialize?.(data);
  }
  async resolve(specifier, parentURL, importAttributes = { __proto__: null }) {
    const context = { conditions: resolver.defaultConditions('import').list, importAttributes, parentURL };
    const { output, who } = await runChain('resolve', this.#resolve, specifier, context, (step, s) => validateString(s, `${step} specifier`));
    const { format, url } = output;
    if (typeof url !== 'string' || !isURL(url)) throw new ERR_INVALID_RETURN_PROPERTY_VALUE('a URL string', who, 'url', url);
    let attributes = output.importAttributes;
    if (!('importAttributes' in output) && 'importAssertions' in output) { warnAssertions(); attributes = output.importAssertions; }
    if (attributes != null && typeof attributes !== 'object') throw new ERR_INVALID_RETURN_PROPERTY_VALUE('an object', who, 'importAttributes', attributes);
    if (format != null && typeof format !== 'string') throw new ERR_INVALID_RETURN_PROPERTY_VALUE('a string', who, 'format', format);
    return { __proto__: null, format, importAttributes: attributes, url };
  }
  async load(url, context = kEmptyObject) {
    const { output, who } = await runChain('load', this.#load, url, { ...context }, (step, u) => {
      if (typeof u !== 'string') throw new ERR_INVALID_ARG_TYPE(`${step} url`, 'a URL string', u);
      if (!isURL(u)) throw new ERR_INVALID_ARG_VALUE(`${step} url`, u, 'should be a URL string');
    });
    const { format, source, responseURL = url } = output;
    if (typeof responseURL !== 'string' || !URL.canParse(responseURL) || new URL(responseURL).href !== responseURL) throw new ERR_INVALID_RETURN_PROPERTY_VALUE('undefined or a fully resolved URL string', who, 'responseURL', responseURL);
    if (format == null) require('internal/modules/esm/loader').throwUnknownFormat(url, format);
    if (typeof format !== 'string') throw new ERR_INVALID_RETURN_PROPERTY_VALUE('a string', who, 'format', format);
    if (source != null && typeof source !== 'string' && !hooks.isBytes(source)) throw new ERR_INVALID_RETURN_PROPERTY_VALUE('a string, an ArrayBuffer, or a TypedArray', who, 'source', source);
    return { __proto__: null, format, responseURL, source };
  }
}

/** What the hooks process runs instead of a program. */
function serve({ workerCondition }) {
  const { control } = require('internal/worker').state;
  if (workerCondition) resolver.enableWorkerCondition();
  const chains = new Chains();
  let waiting = false; // for the answer to a request
  const reply = (status, body) => {
    waiting = false;
    try { control.postMessage({ type: REPLY, status, body }); } catch (err) { control.postMessage({ type: REPLY, status: 'error', body: wrapError(err) }); }
  };
  const handle = (work) => {
    waiting = true;
    work().then((body) => reply('success', body), (err) => reply('error', wrapError(err)));
  };
  handle(async () => {
    require('internal/modules/esm/loader').setAsyncHooks(chains);
    require('internal/modules/cjs/loader').Module._preloadModules(getOption('--require'));
    const parentURL = resolver.cwdURL();
    for (const specifier of getOption('--experimental-loader')) await chains.register(specifier, parentURL);
  });
  const take = ({ type, method, args }) => { if (type === REQUEST) handle(() => chains[method](...args)); };
  control.on('message', take); // while timers or the like keep the loop going
  m.setRef(control, false);
  // Otherwise requests are read from the link whenever the loop has nothing to do, so that a hook that waits
  // for something that cannot happen any more is noticed.
  process.on('beforeExit', () => {
    if (waiting) reply('never');
    const { link } = m.endOf(control);
    for (;;) {
      const got = m.receive(control);
      if (got === undefined) {
        if (link.ended || link.fd < 0) sys.exit(1);
        for (const l of m.Link.busy) l.flushNow();
        sys.poll([link.fd, 1], -1);
        continue;
      }
      const [message] = got;
      if (message.type !== REQUEST) continue;
      loop.queuePending(() => take(message));
      return;
    }
  });
}
function wrapError(err) {
  if (err === null || (typeof err !== 'object' && typeof err !== 'function' && typeof err !== 'symbol')) return { object: false, value: err };
  let serialized;
  try { serialized = serializeError(err); } catch { /* said on the other side */ }
  return { object: true, serialized };
}

module.exports = { start, serve };
