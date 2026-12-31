'use strict';
// ES module loading on top of the engine's module records.
//
// A "job" is a module being loaded or already loaded: its URL, its record in the engine, whether it
// came from CommonJS. The cache has one job per URL and `type` attribute. Except in the process
// that runs asynchronous hooks (internal/loader_worker.js), everything up to evaluation is
// synchronous: resolve, load, translate into a record, and the same for all it imports.
const path = require('path');
const cjs = require('internal/modules/cjs/loader');
const compileCache = require('internal/compile_cache');
const watching = require('internal/watch_mode/report');
const hooks = require('internal/module_hooks');
const resolver = require('internal/resolve');
const { URL, isURL, pathToFileURL, fileHref, fileURLToPath } = require('internal/url');
const { codes: { ERR_INVALID_RETURN_PROPERTY_VALUE, ERR_INVALID_URL, ERR_IMPORT_ATTRIBUTE_MISSING, ERR_IMPORT_ATTRIBUTE_TYPE_INCOMPATIBLE, ERR_IMPORT_ATTRIBUTE_UNSUPPORTED,
  ERR_REQUIRE_ASYNC_MODULE, ERR_REQUIRE_CYCLE_MODULE, ERR_REQUIRE_ESM, ERR_REQUIRE_ESM_RACE_CONDITION, ERR_SOURCE_PHASE_NOT_DEFINED, ERR_UNKNOWN_BUILTIN_MODULE, ERR_UNKNOWN_FILE_EXTENSION,
  ERR_MODULE_NOT_FOUND, ERR_UNKNOWN_MODULE_FORMAT, ERR_UNSUPPORTED_ESM_URL_SCHEME, ERR_WEBASSEMBLY_NOT_SUPPORTED }, withPlainStack } = require('internal/errors');
const { validateString } = require('internal/validators');
const { getOption } = require('internal/options');
const { deprecate, emitExperimentalWarning, kEmptyObject, setOwnProperty } = require('internal/util');

const { isBytes, decode } = hooks;
const LINKED = 2, EVALUATING = 3; // record statuses; higher ones: waiting for top-level await, evaluated
const DEFER = 1, SOURCE = 2; // import phases; 0 is the ordinary one
const kImport = 0, kImportInRequired = 1, kRequireInImported = 2; // who asks for a module

const toFilename = (url) => {
  if (!url?.startsWith('file://')) return url;
  try { return fileURLToPath(url); } catch { return URL.canParse(url) ? new URL(url).pathname : url; }
};
const text = (source) => {
  if (typeof source === 'string') return source;
  checkSource(source);
  return decode(source);
};
function checkSource(source, allowString = true) {
  if (!(allowString && typeof source === 'string') && !isBytes(source)) throw new ERR_INVALID_RETURN_PROPERTY_VALUE(`${allowString ? 'string, ' : ''}array buffer, or typed array`, 'load', 'source', source);
}

// ---- formats

/** The format of a data: URL's media type, or null. */
function formatOfMime(mime) {
  if (/^\s*(text|application)\/javascript\s*(;\s*charset=utf-?8\s*)?$/i.test(mime)) return 'module';
  if (mime === 'application/json') return 'json';
  if (mime === 'application/wasm') return 'wasm';
  return getOption('--experimental-import-text') && /^\s*text\/plain\s*(;\s*charset=utf-?8\s*)?$/i.test(mime) ? 'text' : null;
}
/** The extension of the last part of a URL's path. */
function extensionOf({ pathname }) {
  const name = pathname.slice(pathname.lastIndexOf('/') + 1), dot = name.lastIndexOf('.');
  return dot < 1 ? '' : name.slice(dot);
}
const stripsTypes = () => getOption('--strip-types') !== false && require('internal/typescript').available;
const extensionFormats = (ext) => {
  switch (ext) {
    case '.cjs': return 'commonjs';
    case '.mjs': return 'module';
    case '.json': return 'json';
    case '.wasm': return 'wasm';
    case '.node': return getOption('--experimental-addon-modules') !== false ? 'addon' : undefined;
    case '.mts': return stripsTypes() ? 'module-typescript' : undefined;
    case '.cts': return stripsTypes() ? 'commonjs-typescript' : undefined;
    default: return undefined;
  }
};
/** CommonJS or ES module, by syntax; null while there is no source to look at. */
function detectFormat(source, url) {
  const detect = getOption('--experimental-detect-module') !== false;
  if (!source) return detect ? null : 'commonjs';
  if (!detect) return 'commonjs';
  const file = fileURLToPath(url), entry = compileCache.lookup('CommonJS', file, text(source));
  if (entry?.data?.format !== undefined) return entry.data.format;
  if (!cjs.looksLikeModule(text(source), file)) return 'commonjs';
  compileCache.initialize(entry, { format: 'module' });
  return 'module';
}
const typeless = new Set();
function warnTypeless(url) {
  if (url.pathname.includes('/node_modules/')) return;
  const pkg = resolver.packageScope(fileURLToPath(url));
  if (!pkg || typeless.has(pkg.jsonPath)) return;
  typeless.add(pkg.jsonPath);
  process.emitWarning(`Module type of ${url} is not specified and it doesn't parse as CommonJS.\nReparsing as ES module because module syntax was detected. This incurs a performance overhead.\nTo eliminate this warning, add "type": "module" to ${pkg.jsonPath}.`, { code: 'MODULE_TYPELESS_PACKAGE_JSON' });
}
const isWasm = (source) => typeof source !== 'string' && source.length >= 4 && source[0] === 0 && source[1] === 0x61 && source[2] === 0x73 && source[3] === 0x6d;
/** The format of a module nothing was said about. Without source and with `lenient`, what can be told already. */
function defaultFormat(url, attributes, lenient, source) {
  if (attributes?.type === 'text' && getOption('--experimental-import-text')) return 'text';
  if (url.protocol === 'node:') return 'builtin';
  if (url.protocol === 'data:') return formatOfMime(/^([^/]+\/[^;,]+)(?:;[^,]*)?,/.exec(url.pathname)?.[1] ?? null);
  if (url.protocol !== 'file:') return null;
  const ext = extensionOf(url);
  if (ext === '.js') {
    const type = resolver.packageType(fileURLToPath(url));
    if (type !== 'none') return type;
    const format = detectFormat(source, url);
    if (format === 'module') warnTypeless(url);
    return format;
  }
  if (ext === '.ts' && stripsTypes()) {
    const type = resolver.packageType(fileURLToPath(url));
    if (type !== 'none') return `${type}-typescript`;
    if (!source) return null;
    const format = detectFormat(require('internal/typescript').stripModuleTypes(text(source), fileURLToPath(url)), url);
    if (format === 'module') warnTypeless(url);
    return `${format}-typescript`;
  }
  if (ext === '') {
    const type = resolver.packageType(fileURLToPath(url));
    if (type === 'commonjs') return type;
    if (!source && type === 'module') { try { source = require('fs').readFileSync(url); } catch { return 'module'; } }
    if (!source) return null;
    return isWasm(source) ? 'wasm' : type === 'module' ? type : detectFormat(source, url);
  }
  const format = extensionFormats(ext);
  if (format || lenient) return format;
  throw new ERR_UNKNOWN_FILE_EXTENSION(ext, fileURLToPath(url));
}

const implicit = new Set(['builtin', 'commonjs', 'module', 'wasm']);
/** Checks import attributes against what was loaded. */
function validateAttributes(url, format, attributes = kEmptyObject) {
  for (const key of Object.keys(attributes)) if (key !== 'type') throw new ERR_IMPORT_ATTRIBUTE_UNSUPPORTED(key, attributes[key], url);
  const textual = getOption('--experimental-import-text');
  const wanted = format === 'json' || (format === 'text' && textual) ? format : undefined;
  if (wanted === undefined && !implicit.has(format)) return;
  if (!Object.hasOwn(attributes, 'type')) {
    if (wanted === undefined) return;
    throw new ERR_IMPORT_ATTRIBUTE_MISSING(url, 'type', wanted);
  }
  const { type } = attributes;
  if (type === wanted) return;
  validateString(type, 'type');
  if (type !== 'json' && !(type === 'text' && textual)) throw new ERR_IMPORT_ATTRIBUTE_UNSUPPORTED('type', type, url);
  throw new ERR_IMPORT_ATTRIBUTE_TYPE_INCOMPATIBLE(url, type);
}

// ---- the default load step

/** The bytes a data: URL holds. */
function dataOf(url) {
  const all = url.href.slice(5).replace(/#[^]*$/, '');
  const comma = all.indexOf(',');
  if (comma === -1) throw new ERR_INVALID_URL(url.href);
  const raw = all.slice(comma + 1);
  let bytes = Buffer.from(raw);
  if (raw.includes('%')) {
    const hex = (c) => (c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1);
    let n = 0;
    for (let i = 0; i < bytes.length; i++) {
      const hi = bytes[i] === 37 ? hex(bytes[i + 1]) : -1, lo = hi === -1 ? -1 : hex(bytes[i + 2]);
      if (lo !== -1) { bytes[n++] = hi * 16 + lo; i += 2; } else bytes[n++] = bytes[i];
    }
    bytes = bytes.subarray(0, n);
  }
  if (!/;\s*base64\s*$/i.test(all.slice(0, comma))) return bytes;
  try { return Buffer.from(atob(bytes.latin1Slice()), 'latin1'); } catch { throw new ERR_INVALID_URL(url.href); }
}
function readURL(url) {
  if (url.protocol === 'file:') return require('fs').readFileSync(url);
  if (url.protocol === 'data:') return dataOf(url);
  throw new ERR_UNSUPPORTED_ESM_URL_SCHEME(url, ['file', 'data']);
}
/** Reads a module and says what it is. `asynchronous`: as the last step of asynchronous hooks, where CommonJS has no source. */
function defaultLoad(url, context = kEmptyObject, asynchronous = false) {
  let { importAttributes, format, source } = context;
  if (asynchronous && importAttributes == null && !('importAttributes' in context) && 'importAssertions' in context) importAttributes = context.importAssertions;
  const parsed = new URL(url);
  if (!['file:', 'data:', 'node:', 'https:', 'http:'].includes(parsed.protocol)) throw new ERR_UNSUPPORTED_ESM_URL_SCHEME(parsed, ['file', 'data', 'node']);
  if (parsed.protocol === 'node:') {
    source = null;
    format ??= 'builtin';
  } else if (format === 'addon') source = null;
  else if (!asynchronous || format !== 'commonjs') {
    source ??= readURL(parsed);
    if (format == null) {
      format = defaultFormat(parsed, importAttributes, false, source);
      if (asynchronous && format === 'commonjs') source = null;
    }
  }
  validateAttributes(url, format, importAttributes);
  return { __proto__: null, format, responseURL: parsed.href, source };
}
function throwUnknownFormat(url, format) {
  throw new ERR_UNKNOWN_MODULE_FORMAT(/^data:([^/]+\/[^;,]+)(?:;[^,]*)?,/.exec(url)?.[1] ?? format, url);
}

// ---- resolving and loading, through the hooks

/** The asynchronous hooks: a proxy to their process, or in that process the chain itself. */
let asyncHooks;
const inHooksThread = () => asyncHooks?.isHooksThread === true;

const resolved = new Map(); // parent URL -> request -> result of the default resolver
function cachedResolve(specifier, context) {
  const { parentURL, importAttributes } = context;
  const names = Object.keys(importAttributes);
  const key = names.length === 0 ? specifier : `${specifier}::${names.sort().map((k) => JSON.stringify([k, importAttributes[k]])).join()}`;
  let known = resolved.get(parentURL);
  if (known === undefined) resolved.set(parentURL, known = new Map());
  let result = known.get(key);
  if (result === undefined) { result = resolver.defaultResolve(specifier, context); known.set(key, result); }
  return { ...result };
}
// The main script of a single executable application can only import built-in modules.
let restricted, builtinFor;
const restrict = (url, find) => { restricted = url; builtinFor = find; };

function resolveSync(parentURL, request, skipHooks = false) {
  const specifier = `${request.specifier}`, attributes = request.attributes ?? kEmptyObject;
  if (parentURL === restricted && restricted !== undefined) {
    return { __proto__: null, url: `node:${builtinFor(specifier)}`, format: 'builtin', byHooks: false };
  }
  const { list } = resolver.defaultConditions('import');
  let byDefault = false;
  const last = (spec, context) => {
    if (asyncHooks?.resolveSync) return asyncHooks.resolveSync(spec, context.parentURL, context.importAttributes);
    byDefault = true;
    return cachedResolve(spec, context);
  };
  if (skipHooks || hooks.resolveHooks.length === 0) return { ...last(specifier, { __proto__: null, ...request, conditions: list, parentURL, importAttributes: attributes }), byHooks: false };
  const result = hooks.resolveWithHooks(specifier, parentURL, attributes, list, last);
  return { ...result, byHooks: !byDefault };
}
function loadSync(url, context) {
  let here = true;
  if (url.startsWith('file:')) watching.imported(url);
  const last = (u, c) => {
    here = !asyncHooks?.loadSync;
    return here ? defaultLoad(u, c) : asyncHooks.loadSync(u, c);
  };
  const result = hooks.loadHooks.length === 0 ? last(url, context) : hooks.loadWithHooks(url, context.format, context.importAttributes, resolver.defaultConditions('import').list, last);
  return { ...result, here };
}

// ---- jobs

const cache = new Map(); // URL -> type -> job
const cached = (url, type = 'javascript') => cache.get(url)?.get(type);
function remember(url, type = 'javascript', job) {
  let types = cache.get(url);
  if (types === undefined) cache.set(url, types = new Map());
  types.set(type, job);
}
function forget(url, type = 'javascript') { cache.get(url)?.delete(type); }

/** What a record asks for: { specifier, phase, attributes }. */
function requestsOf(id) {
  return sys.moduleRequests(id).map(([specifier, phase, ...list]) => ({ __proto__: null, specifier, phase, attributes: attributesOf(list) }));
}
function attributesOf(list) {
  const out = { __proto__: null };
  for (let i = 0; i < list.length; i += 2) out[list[i]] = list[i + 1];
  return out;
}

function getJob(parentURL, request, kind) {
  return jobFor(parentURL, resolveSync(parentURL, request), request, kind);
}
function jobFor(parentURL, found, request, kind) {
  const { url, format } = found;
  const attributes = found.importAttributes ?? request.attributes ?? kEmptyObject;
  let job = cached(url, attributes.type);
  if (job !== undefined) {
    if (kind === kImportInRequired) {
      if (job.id === undefined) throw new ERR_REQUIRE_ESM_RACE_CONDITION(url, parentURL, inHooksThread());
      if (sys.moduleStatus(job.id)[0] === EVALUATING) throw new ERR_REQUIRE_CYCLE_MODULE(`Cannot import Module ${request.specifier} in a cycle.${parentURL ? ` (from ${toFilename(parentURL)})` : ''}`);
    }
    if (request.phase !== SOURCE && !job.linked && job.id !== undefined) link(job, kind);
    return job;
  }
  const loaded = loadSync(url, { __proto__: null, format, importAttributes: attributes });
  let key = loaded.format;
  if (kind === kImportInRequired) {
    if (key === 'commonjs' || key === 'commonjs-typescript') key = `commonjs-sync${key.slice(8)}`;
  } else if (kind === kRequireInImported) {
    if (key === 'wasm') throw new ERR_UNKNOWN_MODULE_FORMAT(key, url);
    if ((key === 'module' || key === 'module-typescript') && getOption('--experimental-require-module') === false) throw new ERR_REQUIRE_ESM(url, true);
  }
  job = translate(url, { ...found, ...loaded, key, parentURL });
  if (kind === kImportInRequired && job.module?.[cjs.kIsExecuting]) {
    throw new ERR_REQUIRE_CYCLE_MODULE(`Cannot import CommonJS Module ${request.specifier} in a cycle.${parentURL ? ` (from ${toFilename(parentURL)})` : ''}`);
  }
  job.type = attributes.type;
  if (request.phase !== SOURCE) link(job, kind);
  remember(url, job.type, job);
  return job;
}
/** Gives a record the records it imports. While that goes on the job is in the cache, for cycles. */
function link(job, kind) {
  job.linked = true;
  job.requests = requestsOf(job.id);
  if (job.requests.length === 0) return;
  const known = cached(job.url, job.type) !== undefined;
  remember(job.url, job.type, job);
  try {
    const imports = [];
    for (const request of job.requests) imports.push(getJob(job.url, request, kind)); // (a loop: `map` would be in the stacks of errors)
    job.imports = imports;
    sys.setModuleLinks(job.id, job.imports.map((j) => j.id));
  } finally { if (!known) forget(job.url, job.type); }
}

/** The same with asynchronous hooks: the record exists once `loading` settles, its imports once `linked` does. */
async function getJobAsync(parentURL, request) {
  const found = await asyncHooks.resolve(`${request.specifier}`, parentURL, request.attributes ?? kEmptyObject);
  const { url, format } = found;
  const attributes = found.importAttributes ?? request.attributes ?? kEmptyObject;
  const known = cached(url, attributes.type);
  if (known !== undefined) return known;
  const job = { __proto__: null, url, type: attributes.type, id: undefined };
  job.loading = (async () => {
    const loaded = await asyncHooks.load(url, { format, importAttributes: attributes });
    Object.assign(job, translate(url, { ...found, ...loaded, key: loaded.format, parentURL }));
  })();
  job.linked = (async () => {
    await job.loading;
    job.requests = requestsOf(job.id);
    job.imports = await Promise.all(job.requests.map((r) => getJobAsync(url, r)));
    await Promise.all(job.imports.map((j) => j.loading));
    sys.setModuleLinks(job.id, job.imports.map((j) => j.id));
  })();
  job.loading.catch(() => {});
  job.linked.catch(() => {});
  remember(url, job.type, job);
  return job;
}
async function wholeGraph(job, seen = new Set()) {
  if (seen.has(job)) return;
  seen.add(job);
  await job.linked;
  await Promise.all((job.imports ?? []).map((j) => wholeGraph(j, seen)));
}

function instantiate(job) {
  try { sys.instantiateModule(job.id); } catch (err) {
    explainMissingExport(err, job);
    // Node puts the place in front itself here, and leaves no line between
    if (typeof err?.stack === 'string') err.stack = err.stack.replace(/^([^\n]*:\d+\n[^\n]*\n *\^+)\n\n/, '$1\n');
    throw err;
  }
}
/** Why a CommonJS module lacks a name that an ES module imports. */
function explainMissingExport(err, job) {
  const m = /module '(.*)' does not provide an export named '(.+)'/.exec(err.message);
  if (!m || getOption('--enable-source-maps')) return;
  const [, specifier, name] = m;
  const i = job.requests?.findIndex((r) => r.specifier === specifier) ?? -1;
  if (i === -1 || !job.imports?.[i].isCommonJS) return;
  const before = err.message, { stack } = err;
  const names = /{.*}/.exec(stack.split('\n', 2)[1])?.[0].replace(/\s+as\s+/g, ': ');
  err.message = `Named export '${name}' not found. The requested module '${specifier}' is a CommonJS module, which may not support all module.exports as named exports.\nCommonJS modules can always be imported via the default export, for example using:` +
    `\n\nimport pkg from '${specifier}';\n${names ? `const ${names} = pkg;\n` : ''}`;
  err.stack = stack.replace(before, () => err.message);
}
/** Explains missing CommonJS variables in an ES module. */
function explainScope(err, job) {
  let name;
  try { name = err?.name === 'ReferenceError' && /^(require|module|exports|__filename|__dirname) is not defined$/.exec(err.message)?.[1]; } catch { return; }
  if (!name) return;
  const before = err.message, { stack } = err;
  if (sys.moduleStatus(job.id)[3]) {
    if (!job.evaluated) return; // Node says it only of the code of -e
    const advice = { __proto__: null, require: 'replace require() with import', module: 'use export instead of module.exports/exports', exports: 'use export instead of module.exports/exports', __filename: 'use import.meta.filename instead', __dirname: 'use import.meta.dirname instead' }[name];
    err.message = `Cannot determine intended module format because both '${name}' and top-level await are present. If the code is intended to be CommonJS, wrap await in an async function. If the code is intended to be an ES module, ${advice}.`;
    err.code = 'ERR_AMBIGUOUS_MODULE_SYNTAX';
  } else {
    err.message += ` in ES module scope${name === 'require' ? ', you can use import instead' : ''}`;
    const pkg = job.url.startsWith('file://') && /\.js(\?[^#]*)?(#.*)?$/.test(job.url) ? resolver.packageScope(fileURLToPath(job.url)) : undefined;
    if (pkg?.type === 'module') err.message += `\nThis file is being treated as an ES module because it has a '.js' file extension and '${pkg.jsonPath}' contains "type": "module". To treat it as a CommonJS script, rename it to use the '.cjs' file extension.`;
  }
  if (typeof stack === 'string') err.stack = stack.replace(before, () => err.message);
}

let entry; // the job of the program's main module
/** Evaluates a module and everything below it. */
async function run(job, isEntry) {
  if (inHooksThread() && job.loading) await wholeGraph(job);
  const [status, failed, error] = sys.moduleStatus(job.id);
  if (failed) throw error;
  if (status > LINKED) {
    if (status > EVALUATING) await (job.evaluation ?? sys.evaluateModule(job.id));
    return;
  }
  if (status < LINKED) instantiate(job);
  if (isEntry) entry = job;
  try {
    // without top-level await this is over before the call returns
    job.evaluation = sys.evaluateModule(job.id);
    if (job.evaluation) await job.evaluation;
  } catch (err) { explainScope(err, job); throw err; } finally { job.evaluation = undefined; }
}
/** Evaluates a graph without top-level await at once. */
function runNow(job, parent) {
  const [status, failed, error] = sys.moduleStatus(job.id);
  if (status < LINKED) instantiate(job);
  refuseAsyncGraph(job, parent);
  if (failed) throw error;
  if (status < EVALUATING) { try { sys.evaluateModule(job.id); } catch (err) { explainScope(err, job); sys.passOn(err); } }
}

let importChannel;
/** The tracing channel of import(); nobody can have subscribed before the module is loaded. */
function channel() {
  if (require('internal/builtins').loaded.diagnostics_channel === undefined) return undefined;
  importChannel ??= require('diagnostics_channel').tracingChannel('module.import');
  return importChannel.hasSubscribers ? importChannel : undefined;
}
/** import(): a promise of the namespace. */
async function importModule(specifier, parentURL, attributes = kEmptyObject, phase = 0, isEntry = false) {
  const work = async () => {
    const request = { __proto__: null, specifier, phase, attributes };
    let job;
    try { job = await (inHooksThread() ? getJobAsync(parentURL, request) : getJob(parentURL, request, kImport)); } catch (err) {
      if (err?.code === 'ERR_ASYNC_LOADER_REQUEST_NEVER_SETTLED') return new Promise(() => {});
      throw err;
    }
    if (phase === SOURCE) { if (job.sourceObject === undefined) throw new ERR_SOURCE_PHASE_NOT_DEFINED(job.url); return job.sourceObject; }
    if (phase === DEFER) return deferred(job);
    await run(job, isEntry);
    return sys.moduleNamespace(job.id);
  };
  const traced = channel();
  return traced ? traced.tracePromise(work, { __proto__: null, parentURL, url: specifier }) : work();
}
/** import.defer(): only what has top-level await runs now, the rest on first use of the namespace. */
async function deferred(job) {
  if (sys.moduleStatus(job.id)[0] < LINKED) instantiate(job);
  await Promise.all(sys.asyncDependencies(job.id).map((id) => sys.evaluateModule(id)));
  return sys.moduleNamespace(job.id, true);
}

// ---- turning source into records

let wasmLoaded = false; // whether there are WebAssembly modules
const job = (url, id, more) => ({ __proto__: null, url, id, ...more });
function sourceModule(url, source) {
  const entry = compileCache.lookup('ESM', url, source);
  const id = withPlainStack(() => sys.newSourceModule(url, source, undefined, undefined, 0, 0, entry?.code));
  compileCache.initialize(entry, { format: 'module' }, id);
  if (getOption('--enable-source-maps') || process.env.NODE_V8_COVERAGE) require('internal/source_map').note(url, source);
  return job(url, id, { source: sys.moduleStatus(id)[3] ? source : undefined });
}
/** A module whose only export is a value. */
function valueModule(url, value) {
  const id = sys.newSyntheticModule(url, ['default'], () => { sys.setSyntheticExport(id, 'default', typeof value === 'function' ? value() : value); });
  return job(url, id);
}
function translate(url, context) {
  const { format, key, source, parentURL } = context;
  if (format == null) throwUnknownFormat(url, format);
  switch (key) {
    case 'module': checkSource(source); return sourceModule(url, text(source));
    case 'module-typescript': checkSource(source); return sourceModule(url, require('internal/typescript').stripModuleTypes(text(source), url));
    case 'commonjs': case 'commonjs-sync': return commonjsModule(url, context);
    case 'commonjs-typescript': case 'commonjs-sync-typescript':
      checkSource(source);
      return commonjsModule(url, { ...context, key: key.replace('-typescript', ''), source: require('internal/typescript').stripModuleTypes(text(source), url) });
    case 'json': checkSource(source); return jsonModule(url, source);
    case 'builtin': return builtinModule(url);
    case 'text': emitExperimentalWarning('Text import'); checkSource(source); { const value = text(source); return valueModule(url, () => value); }
    case 'addon':
      emitExperimentalWarning('Importing addons');
      if (source !== null) throw new ERR_INVALID_RETURN_PROPERTY_VALUE('null', 'load', 'source', source);
      return addonModule(url, parentURL);
    case 'wasm': {
      if (typeof WebAssembly === 'undefined') throw new ERR_WEBASSEMBLY_NOT_SUPPORTED('WebAssembly module imports');
      checkSource(source, false);
      wasmLoaded = true;
      const { id, module } = require('internal/wasm_esm').translate(url, source, toFilename(url));
      return job(url, id, { sourceObject: module });
    }
    default: throw new ERR_UNKNOWN_MODULE_FORMAT(key, url);
  }
}

/** JSON files are shared with require(), unless the URL has a query or a fragment. */
function jsonModule(url, source) {
  const { _cache } = cjs.Module;
  const file = url.startsWith('file:') ? fileURLToPath(url) : undefined;
  const shared = file !== undefined && !/[?#]/.test(url);
  let module = shared ? _cache[file] : undefined;
  if (!module?.loaded) {
    try { module = { exports: JSON.parse(text(source).replace(/^\ufeff/, '')), loaded: true }; } catch (err) {
      err.message = `${file ?? url}: ${err.message}`;
      throw err;
    }
    if (shared) _cache[file] = module;
    cjsModules.set(url, module);
  }
  return valueModule(url, () => module.exports);
}

const syncs = new Map(); // node: URL -> function that copies the current values of its exports
function builtinModule(url) {
  const name = url.startsWith('node:') ? url.slice(5) : undefined;
  if (name === undefined || cjs.builtinId(url) === undefined) throw new ERR_UNKNOWN_BUILTIN_MODULE(url);
  const exports = cjs.loadBuiltin(name);
  cjsModules.set(url, { exports, loaded: true });
  const names = cjs.builtinNames.get(name).filter((k) => k !== 'default');
  const set = () => {
    for (const n of names) { let v; try { v = exports[n]; } catch { v = undefined; } sys.setSyntheticExport(id, n, v); }
    sys.setSyntheticExport(id, 'default', exports);
  };
  const id = sys.newSyntheticModule(url, [...names, 'default'], set);
  syncs.set(url, set);
  return job(url, id);
}
const syncBuiltins = () => { for (const set of syncs.values()) set(); };

// ---- CommonJS modules imported by ES modules

const cjsModules = new Map(); // URL -> the Module, or the like of it
const nameLists = new WeakMap(); // Module -> names of its exports
/** The names a CommonJS module exports, with those of the modules it re-exports. */
function exportNames(filename, source, format) {
  const module = cjs.emplace(filename);
  if (nameLists.has(module)) return { module, names: nameLists.get(module) };
  source ??= cjs.loadSource(module, filename, format).source;
  cjs.privateOf(module).source = source;
  source = text(source ?? '');
  const entry = compileCache.lookup('CommonJS', filename, source);
  const found = entry?.data?.names !== undefined ? entry.data : require('internal/cjs_lexer').parseExports(source);
  if (entry) entry.data = { ...entry.data, names: [...found.names], reexports: found.reexports };
  const names = new Set(found.names), { reexports } = found;
  nameLists.set(module, names);
  for (const request of reexports) {
    let found;
    try { found = cjs.resolveForCJS(request, module, false, kEmptyObject); } catch { continue; }
    if (found.format === 'commonjs' || (cjs.builtinId(found.filename) === undefined && cjs.findExtension(found.filename) === '.js')) {
      for (const n of exportNames(found.filename, undefined, found.format).names) names.add(n);
    }
  }
  return { module, names };
}
function commonjsModule(url, context) {
  const filename = toFilename(url), isMain = context.parentURL === undefined;
  let { source } = context;
  try { source = text(source ?? readURL(new URL(url))); } catch { source = undefined; } // its own loader will say what is wrong
  const { module, names } = exportNames(filename, source, context.format);
  cjsModules.set(url, module);
  if (isMain) setOwnProperty(process, 'mainModule', module);
  const id = sys.newSyntheticModule(url, [...new Set([...names, 'default', 'module.exports'])], () => {
    if (!module.loaded) {
      if (context.key === 'commonjs-sync' || context.here || context.source == null) loadCJSModuleWithModuleLoad(module, source, url, filename, isMain, context);
      else loadCustomized(module, source, url, filename);
    }
    const exports = takeExports(module);
    for (const n of names) {
      if (n === 'default' || n === 'module.exports' || exports == null || !Object.hasOwn(exports, n)) continue;
      let v;
      try { v = exports[n]; } catch { /* a getter failed */ }
      sys.setSyntheticExport(id, n, v);
    }
    sys.setSyntheticExport(id, 'default', exports);
    sys.setSyntheticExport(id, 'module.exports', exports);
  });
  return job(url, id, { isCommonJS: context.format === 'commonjs', synthetic: true, module });
}
/** What the module exported when it had been loaded, even if module.exports was changed since. */
function takeExports(module) {
  const own = cjs.privateOf(module);
  const exports = own.exports !== undefined ? own.exports : module.exports;
  own.exports = undefined;
  return exports;
}
function loadCJSModuleWithModuleLoad(module, source, url, filename, isMain, context) {
  const options = { __proto__: null, skipHooks: true };
  if (context.byHooks) { options.resolved = { __proto__: null, filename, format: context.format, url }; options.source = source; }
  const exports = cjs.wrapModuleLoad(filename, undefined, isMain, options);
  if (!module.loaded) { module.exports = exports; module.loaded = true; }
  cjs.privateOf(module).exports = exports;
}
function addonModule(url, parentURL) {
  const filename = toFilename(url), module = cjs.emplace(filename);
  cjsModules.set(url, module);
  if (parentURL === undefined) setOwnProperty(process, 'mainModule', module);
  const id = sys.newSyntheticModule(url, ['default', 'module.exports'], () => {
    if (!module.loaded) cjs.wrapModuleLoad(filename, null, parentURL === undefined, { __proto__: null, skipHooks: true });
    const exports = takeExports(module);
    sys.setSyntheticExport(id, 'default', exports);
    sys.setSyntheticExport(id, 'module.exports', exports);
  });
  return job(url, id, { synthetic: true, module });
}
/** Runs CommonJS source that came from asynchronous hooks: its require() goes through them too. */
function loadCustomized(module, source, url, filename) {
  const fn = sys.compileFunction(source, filename, 'exports, require, module, __filename, __dirname', url);
  const require = function require(specifier) {
    let attributes = kEmptyObject;
    if (!specifier.startsWith('node:') && cjs.builtinId(specifier) === undefined) {
      const file = cjs.Module._resolveFilename(specifier, module);
      const ext = path.extname(file);
      if (ext === '.json') attributes = { __proto__: null, type: 'json' };
      else if (ext === '.node') return cjs.wrapModuleLoad(specifier, module, false, { __proto__: null, skipHooks: true });
      specifier = `${pathToFileURL(file)}`;
    }
    const wanted = getJob(url, { __proto__: null, specifier, attributes, phase: 0 }, kRequireInImported);
    runNow(wanted, module);
    let m = cjsModules.get(wanted.url);
    if (wanted.synthetic || m?.loaded) return m.exports;
    if (!m) cjsModules.set(wanted.url, m = cjs.emplace(wanted.url));
    if (!m.loaded) { m.exports = exportsForRequire(wanted); m.loaded = true; }
    return m.exports;
  };
  setOwnProperty(require, 'resolve', function resolve(specifier) {
    if (!specifier.startsWith('node:')) {
      const found = cjs.resolveForCJS(specifier, module, false, kEmptyObject);
      if (specifier !== found.filename) specifier = found.url ?? `${pathToFileURL(found.filename)}`;
    }
    return toFilename(resolveSync(url, { __proto__: null, specifier, attributes: kEmptyObject }, true).url);
  });
  setOwnProperty(require, 'main', process.mainModule);
  Reflect.apply(fn, module.exports, [module.exports, require, module, filename, path.dirname(filename)]);
  setOwnProperty(module, 'loaded', true);
}

// ---- require() of ES modules

/** The source positions of a graph's top-level awaits. */
function awaitLocations(id) {
  return sys.moduleGraph(id, true).filter((row) => row[3].length > 0).flatMap(([, url, , positions]) => {
    const source = cached(url)?.source ?? '';
    return positions.map((pos) => {
      const start = source.lastIndexOf('\n', pos - 1) + 1, end = source.indexOf('\n', pos);
      return { __proto__: null, url, line: source.slice(0, start).split('\n').length, column: pos - start + 1, sourceLine: source.slice(start, end === -1 ? undefined : end) };
    });
  });
}
function refuseAsyncGraph(job, parent) {
  if (!sys.isAsyncGraph(job.id)) return;
  const stack = [];
  for (let c = parent; c; c = cjs.parentOf(c)) stack.push(c.filename || c.id);
  throw new ERR_REQUIRE_ASYNC_MODULE(toFilename(job.url), stack, getOption('--experimental-print-required-tla') ? awaitLocations(job.id) : undefined);
}
/** require() of a file that is an ES module: runs it now, returns what require() gives. */
function requireModule(module, filename, source, parent) {
  const url = fileHref(filename);
  if (getOption('--experimental-require-module') === false) throw new ERR_REQUIRE_ESM(url, true);
  let job = cached(url);
  if (job === undefined) {
    job = sourceModule(url, source);
    module[cjs.kRequiredModule] = job;
    remember(url, undefined, job);
    // a graph that cannot be loaded leaves nothing behind
    try { link(job, kImportInRequired); } catch (err) { forget(url); throw err; }
    runNow(job, parent);
    return exportsForRequire(job);
  }
  module[cjs.kRequiredModule] = job;
  const from = toFilename(parent?.filename);
  if (job.id === undefined) throw new ERR_REQUIRE_ESM_RACE_CONDITION(filename, from, inHooksThread());
  const [status, failed, error] = sys.moduleStatus(job.id);
  if (status >= LINKED) refuseAsyncGraph(job, parent);
  if (failed) throw error;
  if (status === EVALUATING) throw cycleError(filename, from);
  if (status < LINKED) throw new ERR_REQUIRE_ESM_RACE_CONDITION(filename, from, false);
  runNow(job, parent);
  return exportsForRequire(job);
}
const cycleError = (filename, from, more = ' A cycle involving require(esm) is not allowed to maintain invariants mandated by the ECMAScript specification. Try making at least part of the dependency in the graph lazily loaded.') => new ERR_REQUIRE_CYCLE_MODULE(`Cannot require() ES Module ${filename} in a cycle.${from ? ` (from ${from})` : ''}${more}`);
/** What require() returns for an evaluated ES module. */
function exportsForRequire({ id, url }) {
  const ns = sys.moduleNamespace(id);
  if (Object.hasOwn(ns, 'module.exports')) return ns['module.exports'];
  if (!Object.hasOwn(ns, 'default') || Object.hasOwn(ns, '__esModule')) return ns;
  // transpiled importers look for __esModule before they use `default`
  const facade = sys.newSourceModule(`${url}#require`, "export * from 'original'; export { default } from 'original'; export const __esModule = true;");
  sys.setModuleLinks(facade, [id]);
  sys.instantiateModule(facade);
  sys.evaluateModule(facade);
  return sys.moduleNamespace(facade);
}

// ---- what the engine asks for

const mains = new Set(); // URLs of modules that nobody imported
function meta(url, object) {
  if (url.startsWith('vm:')) { require('internal/vm').importMeta(url, object); return; }
  if (wasmLoaded && require('internal/wasm_esm').meta(url, object)) return;
  if (url.startsWith('file:')) {
    const file = fileURLToPath(url);
    object.dirname = path.dirname(file);
    object.filename = file;
  }
  object.main = mains.has(url);
  if (!inHooksThread() && url !== restricted) object.resolve = importMetaResolve(url);
  object.url = url;
}
function importMetaResolve(url) {
  return function resolve(specifier, parentURL) {
    try { return resolveSync(getOption('--experimental-import-meta-resolve') ? parentURL ?? url : url, { __proto__: null, specifier }).url; } catch (err) {
      if ((err?.code === 'ERR_UNSUPPORTED_DIR_IMPORT' || err?.code === 'ERR_MODULE_NOT_FOUND') && err.url) return err.url;
      throw err;
    }
  };
}
/** The URL scripts import from. */
function referrerURL(name) {
  if (name[0] === '/') return fileHref(name);
  return URL.canParse(name) ? name : undefined;
}
function dynamic(referrer, specifier, list, phase) {
  if (referrer.startsWith('vm:')) return require('internal/vm').dynamicImport(referrer, specifier, attributesOf(list), phase);
  return importModule(specifier, referrerURL(referrer), attributesOf(list), phase);
}
// Only for a record left without links, when an earlier attempt to load its graph failed half way.
const resolve = (specifier, referrer) => resolveSync(referrerURL(referrer), { __proto__: null, specifier }).url;
const load = (url, type) => jobFor('data:', { url }, { specifier: url, phase: 0, attributes: type ? { type } : kEmptyObject }, kImport).id;
sys.setHooks(resolve, load, meta, dynamic);

// ---- for code in a ShadowRealm: no hooks, no built-in modules, no CommonJS

function resolveForShadow(specifier, referrer) {
  const { url } = resolver.defaultResolve(specifier, { __proto__: null, parentURL: referrer === '' ? resolver.cwdURL() : referrer, conditions: resolver.defaultConditions('import').list, importAttributes: kEmptyObject });
  if (!url.startsWith('node:')) return url;
  if (specifier.startsWith('node:')) throw new ERR_UNKNOWN_BUILTIN_MODULE(specifier);
  throw new ERR_MODULE_NOT_FOUND(specifier, referrer === '' ? `${process.cwd()}/` : toFilename(referrer));
}
function loadForShadow(url, type) {
  const { format, source } = defaultLoad(url, { __proto__: null, importAttributes: type ? { __proto__: null, type } : kEmptyObject });
  if (format === 'module' || format === 'json') return { format, text: text(source) };
  if (format === 'module-typescript') return { format, text: require('internal/typescript').stripModuleTypes(text(source), url) };
  throw new ERR_UNKNOWN_MODULE_FORMAT(format, url);
}

// ---- entry points

/** Starts the program's main module. A promise when it, or something it imports, has top-level await. */
function startMain(url) {
  mains.add(url);
  const work = () => {
    const main = getJob(undefined, { __proto__: null, specifier: url, phase: 0, attributes: kEmptyObject }, kImport);
    if (sys.moduleStatus(main.id)[0] < LINKED) instantiate(main);
    if (sys.isAsyncGraph(main.id)) return main;
    entry = main;
    runNow(main);
    return undefined;
  };
  const traced = channel();
  return traced ? traced.traceSync(work, { __proto__: null, parentURL: undefined, url }) : work();
}
function importMain(url) { mains.add(`${url}`); return importModule(url, undefined, { __proto__: null }, 0, true); }
let evals = 0;
const evalURL = () => `${pathToFileURL(process.cwd())}/[eval${++evals}]`;
/** Runs source text as the main module. */
async function evalModule(source, url = evalURL()) {
  mains.add(url);
  const main = sourceModule(url, source);
  main.evaluated = true;
  remember(url, undefined, main);
  link(main, kImport);
  await run(main, true);
}
/** The awaits that keep the main module from finishing: [url, line, column, source line]. */
function stalledAwaits() {
  if (entry === undefined) return [];
  return sys.moduleGraph(entry.id, true).filter((row) => row[2] === EVALUATING + 1).map((row) => { const at = sys.stalledAwait(row[0]); return at && [row[1], ...at]; }).filter(Boolean);
}

// ---- module.register()

/** Starts the process of the asynchronous hooks. */
function startAsyncHooks() { asyncHooks ??= require('internal/loader_worker').start(); return asyncHooks; }
let warnedLoaderFlag = false;
/** Starts asynchronous hooks given on the command line, if any, and waits until they are ready. */
function waitForHooks() {
  const loaders = getOption('--experimental-loader') ?? [];
  if (loaders.length > 0 && !inHooksThread()) {
    if (!warnedLoaderFlag) {
      warnedLoaderFlag = true;
      const readable = (s) => encodeURIComponent(s).replaceAll("'", '%27').replaceAll('%22', '"').replace(/%2F/ig, '/');
      process.emitWarning(`\`--experimental-loader\` may be removed in the future; instead use \`register()\`:\n--import 'data:text/javascript,import { register } from "node:module"; import { pathToFileURL } from "node:url"; ${loaders.map((l) => `register(${readable(JSON.stringify(l))}, pathToFileURL("./"))`).join('; ')};'`, 'ExperimentalWarning');
    }
    startAsyncHooks();
  }
  asyncHooks?.wait?.();
}
const warnOfRegister = deprecate(() => {}, '`module.register()` is deprecated. Use `module.registerHooks()` instead.', 'DEP0205');
function register(specifier, parentURL = undefined, options) {
  warnOfRegister();
  if (parentURL != null && typeof parentURL === 'object' && !isURL(parentURL)) {
    options = parentURL;
    ({ parentURL } = options);
  }
  startAsyncHooks().register(`${specifier}`, `${parentURL ?? 'data:'}`, options?.data, options?.transferList);
}

/** import() from the library, relative to a path or URL. */
const importNamespace = (specifier, base) => importModule(specifier, base[0] === '/' ? pathToFileURL(base).href : base);

/** Forgets the modules of a file system that is gone. */
function purge(dir) {
  const { href } = pathToFileURL(dir);
  const inside = (url) => typeof url === 'string' && (url === href || url.startsWith(`${href}/`));
  for (const map of [cache, cjsModules, resolved]) for (const url of map.keys()) if (inside(url)) map.delete(url);
  for (const known of resolved.values()) for (const [request, { url }] of known) if (inside(url)) known.delete(request);
}

module.exports = {
  purge, restrict, resolveForShadow, loadForShadow, resolveSync, hooks: { resolve, load, meta, dynamic }, importNamespace, importModule, startMain, importMain, run, evalModule, stalledAwaits, requireModule, exportsForRequire, cycleError, syncBuiltins, defaultFormat, defaultLoad, throwUnknownFormat,
  register, waitForHooks, evalURL, setAsyncHooks(h) { asyncHooks = h; }, toFilename,
};
