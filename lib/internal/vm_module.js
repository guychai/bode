'use strict';
// vm.Module, vm.SourceTextModule and vm.SyntheticModule (--experimental-vm-modules).
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_VM_MODULE_ALREADY_LINKED, ERR_VM_MODULE_DIFFERENT_CONTEXT, ERR_VM_MODULE_CANNOT_CREATE_CACHED_DATA,
  ERR_VM_MODULE_LINK_FAILURE, ERR_MODULE_LINK_MISMATCH, ERR_SOURCE_PHASE_NOT_DEFINED, ERR_VM_MODULE_NOT_MODULE, ERR_VM_MODULE_STATUS } } = require('internal/errors');
const { validateArray, validateBoolean, validateBuffer, validateFunction, validateInt32, validateObject, validateString, validateThisInternalField, validateUint32 } = require('internal/validators');
const { emitExperimentalWarning, kEmptyObject } = require('internal/util');
const { isContext, realmOf, setCallbacks } = require('internal/vm');
const { run } = require('internal/binding/contextify');
const { makeCachedData, tookCachedData } = require('internal/vm_cache');

const kRecord = Symbol('kWrap');
const kContext = Symbol('kContext');
const kPerContextModuleId = Symbol('kPerContextModuleId');
const kLink = Symbol('kLink');
const UNLINKED = 0, LINKING = 1, LINKED = 2, EVALUATING = 3, EVALUATED = 5;
const names = ['unlinked', 'linking', 'linked', 'evaluating', 'evaluated', 'evaluated'];
let globalModuleId = 0;
let nextKey = 0;

// A module is collected with its object, which lives as long as code or a namespace of the module.
const collected = new FinalizationRegistry((key) => { labels.delete(key); setCallbacks(key, undefined); });

const isModule = (object) => typeof object === 'object' && object !== null && Object.hasOwn(object, kRecord);
/** The status of a module record, and whether it failed. */
function stateOf(record) {
  const [status, failed, error] = sys.moduleStatus(record.id);
  return { status, failed: failed || record.failed, error: record.failed ? record.error : error };
}

class Module {
  constructor(options) {
    emitExperimentalWarning('VM Modules');
    if (new.target === Module) throw new TypeError('Module is not a constructor');
    const { context } = options;
    if (context !== undefined) {
      validateObject(context, 'context');
      if (!isContext(context)) throw new ERR_INVALID_ARG_TYPE('options.context', 'vm.Context', context);
    }
    let { identifier } = options;
    if (identifier !== undefined) validateString(identifier, 'options.identifier');
    else if (context === undefined) identifier = `vm:module(${globalModuleId++})`;
    else {
      const n = context[kPerContextModuleId] ?? 0;
      identifier = `vm:module(${n})`;
      Object.defineProperty(context, kPerContextModuleId, { __proto__: null, value: n + 1, writable: true, enumerable: false, configurable: true });
    }
    const key = `vm:module:${++nextKey}`;
    this[kRecord] = { id: options.create(key, identifier, realmOf(context)), key, identifier, failed: false, error: undefined };
    this[kContext] = context;
    sys.ownModule(this[kRecord].id, this);
    collected.register(this, key);
  }

  get identifier() {
    validateThisInternalField(this, kRecord, 'Module');
    return this[kRecord].identifier;
  }

  get context() {
    validateThisInternalField(this, kRecord, 'Module');
    return this[kContext];
  }

  get namespace() {
    validateThisInternalField(this, kRecord, 'Module');
    const { status } = stateOf(this[kRecord]);
    if (status < LINKED) throw new ERR_VM_MODULE_STATUS('must not be unlinked or linking');
    return sys.moduleNamespace(this[kRecord].id);
  }

  get status() {
    validateThisInternalField(this, kRecord, 'Module');
    const { status, failed } = stateOf(this[kRecord]);
    return failed ? 'errored' : names[status];
  }

  get error() {
    validateThisInternalField(this, kRecord, 'Module');
    const { failed, error } = stateOf(this[kRecord]);
    if (!failed) throw new ERR_VM_MODULE_STATUS('must be errored');
    return error;
  }

  async link(linker) {
    validateThisInternalField(this, kRecord, 'Module');
    validateFunction(linker, 'linker');
    if (this.status === 'linked') throw new ERR_VM_MODULE_ALREADY_LINKED();
    if (this.status !== 'unlinked') throw new ERR_VM_MODULE_STATUS('must be unlinked');
    await this[kLink](linker);
    instantiate(this[kRecord]);
  }

  evaluate(options = kEmptyObject) {
    try {
      validateThisInternalField(this, kRecord, 'Module');
      validateObject(options, 'options');
      let { timeout } = options;
      if (timeout === undefined) timeout = -1;
      else validateUint32(timeout, 'options.timeout', true);
      validateBoolean(options.breakOnSigint ?? false, 'options.breakOnSigint');
      const { status, failed } = stateOf(this[kRecord]);
      if (status < LINKED || (status === EVALUATING && !failed)) throw new ERR_VM_MODULE_STATUS('must be one of linked, evaluated, or errored');
      return run(() => sys.runModule(this[kRecord].id, timeout, options.breakOnSigint ?? false), timeout);
    } catch (e) { return Promise.reject(e); }
  }

  [Symbol.for('nodejs.util.inspect.custom')](depth, options) {
    validateThisInternalField(this, kRecord, 'Module');
    if (typeof depth === 'number' && depth < 0) return this;
    const { constructor } = this;
    const o = { __proto__: { constructor } };
    o.status = this.status;
    o.identifier = this.identifier;
    o.context = this.context;
    Object.setPrototypeOf(o, Object.getPrototypeOf(this));
    Object.defineProperty(o, Symbol.toStringTag, { __proto__: null, value: constructor.name, configurable: true });
    return require('internal/inspect').inspect(o, { ...options, customInspect: false });
  }
}

function instantiate(record) {
  if (!record.linked) throw new ERR_VM_MODULE_LINK_FAILURE(`linking error, no modules were given for the requests of '${record.identifier}'`);
  // every request must have been given a module
  for (const [, key, , , specs, deps] of sys.moduleGraph(record.id, true)) {
    deps.forEach((dep, i) => { if (dep === 0xFFFFFFFF) throw new ERR_VM_MODULE_LINK_FAILURE(`request for '${specs[i]}' can not be resolved on module '${labels.get(key) ?? key}' that is not linked`); });
  }
  sys.linkModule(record.id);
}
const labels = new Map(); // key -> identifier

const kNoError = Symbol('kNoError');
class SourceTextModule extends Module {
  #error = kNoError;
  #statusOverride;
  #moduleRequests;
  #dependencySpecifiers;
  #source;

  constructor(sourceText, options = kEmptyObject) {
    validateString(sourceText, 'sourceText');
    validateObject(options, 'options');
    const { lineOffset = 0, columnOffset = 0, initializeImportMeta, importModuleDynamically, context, identifier, cachedData } = options;
    validateInt32(lineOffset, 'options.lineOffset');
    validateInt32(columnOffset, 'options.columnOffset');
    if (initializeImportMeta !== undefined) validateFunction(initializeImportMeta, 'options.initializeImportMeta');
    if (importModuleDynamically !== undefined) validateFunction(importModuleDynamically, 'options.importModuleDynamically');
    if (cachedData !== undefined) validateBuffer(cachedData, 'options.cachedData');
    super({ context, identifier, create(key, name, realm) {
      const id = require('internal/errors').withPlainStack(() => sys.newSourceModule(key, sourceText, realm, name, lineOffset, columnOffset, cachedData));
      if (cachedData !== undefined && !tookCachedData(cachedData, sourceText)) throw new (require('internal/errors').codes.ERR_VM_MODULE_CACHED_DATA_REJECTED)();
      return id;
    } });
    this.#source = sourceText;
    labels.set(this[kRecord].key, this[kRecord].identifier);
    this[kRecord].callbacks = { callback: importModuleDynamically, referrer: this, meta: initializeImportMeta };
    setCallbacks(this[kRecord].key, new WeakRef(this[kRecord].callbacks));
    this.#moduleRequests = Object.freeze(sys.moduleRequests(this[kRecord].id).map(([specifier, phase, ...list]) => {
      const attributes = { __proto__: null };
      for (let i = 0; i < list.length; i += 2) attributes[list[i]] = list[i + 1];
      return Object.freeze({ __proto__: null, specifier, attributes: Object.freeze(attributes), phase: ['evaluation', 'defer', 'source'][phase] });
    }));
  }

  async [kLink](linker) {
    this.#statusOverride = 'linking';
    const linked = [];
    for (const { specifier, attributes } of this.#moduleRequests) {
      const result = linker(specifier, this, { attributes, assert: attributes });
      linked.push(Promise.resolve(result).then(async (module) => {
        if (!isModule(module)) throw new ERR_VM_MODULE_NOT_MODULE();
        if (module.context !== this.context) throw new ERR_VM_MODULE_DIFFERENT_CONTEXT();
        if (module.status === 'errored') throw new ERR_VM_MODULE_LINK_FAILURE(`request for '${specifier}' resolved to an errored module`, module.error);
        if (module.status === 'unlinked') await module[kLink](linker);
        return module; // (not its id: until all are there, nothing else may keep it)
      }));
    }
    try {
      const modules = await Promise.all(linked);
      sys.setModuleLinks(this[kRecord].id, modules.map((module) => module[kRecord].id));
      this[kRecord].linked = true;
    } catch (e) {
      this.#error = e;
      throw e;
    } finally { this.#statusOverride = undefined; }
  }

  linkRequests(modules) {
    validateThisInternalField(this, kRecord, 'SourceTextModule');
    if (this.status !== 'unlinked') throw new ERR_VM_MODULE_STATUS('must be unlinked');
    validateArray(modules, 'modules');
    if (modules.length !== this.#moduleRequests.length) throw new ERR_MODULE_LINK_MISMATCH(`Expected ${this.#moduleRequests.length} modules, got ${modules.length}`);
    const chosen = new Map();
    const ids = modules.map((module, i) => {
      if (!isModule(module)) throw new ERR_VM_MODULE_NOT_MODULE();
      if (module.context !== this.context) throw new ERR_VM_MODULE_DIFFERENT_CONTEXT();
      const { specifier, attributes } = this.#moduleRequests[i];
      const request = JSON.stringify([specifier, attributes]);
      if (chosen.has(request) && chosen.get(request) !== module) throw new ERR_MODULE_LINK_MISMATCH(`Module request '${specifier}' at index ${i} must be linked to the same module requested at index ${this.#moduleRequests.findIndex((r) => JSON.stringify([r.specifier, r.attributes]) === request)}`);
      chosen.set(request, module);
      return module[kRecord].id;
    });
    sys.setModuleLinks(this[kRecord].id, ids);
    this[kRecord].linked = true;
  }

  instantiate() {
    validateThisInternalField(this, kRecord, 'SourceTextModule');
    if (this.status !== 'unlinked') throw new ERR_VM_MODULE_STATUS('must be unlinked');
    instantiate(this[kRecord]);
  }

  get dependencySpecifiers() {
    this.#dependencySpecifiers ??= Object.freeze(this.#moduleRequests.map((request) => request.specifier));
    return this.#dependencySpecifiers;
  }
  get moduleRequests() { return this.#moduleRequests; }
  get status() {
    if (this.#error !== kNoError) return 'errored';
    return this.#statusOverride ?? super.status;
  }
  get error() { return this.#error !== kNoError ? this.#error : super.error; }

  hasAsyncGraph() {
    validateThisInternalField(this, kRecord, 'SourceTextModule');
    if (stateOf(this[kRecord]).status < LINKED) throw new ERR_VM_MODULE_STATUS('must be instantiated');
    return sys.moduleGraph(this[kRecord].id, true).some((row) => row[3].length > 0);
  }
  hasTopLevelAwait() {
    validateThisInternalField(this, kRecord, 'SourceTextModule');
    return sys.moduleStatus(this[kRecord].id)[3];
  }

  createCachedData() {
    const { status } = this;
    if (status === 'evaluating' || status === 'evaluated' || status === 'errored') throw new ERR_VM_MODULE_CANNOT_CREATE_CACHED_DATA();
    return makeCachedData(this[kRecord].id, this.#source);
  }
}

class SyntheticModule extends Module {
  constructor(exportNames, evaluateCallback, options = kEmptyObject) {
    if (!Array.isArray(exportNames) || exportNames.some((e) => typeof e !== 'string')) throw new ERR_INVALID_ARG_TYPE('exportNames', 'Array of unique strings', exportNames);
    exportNames.forEach((name, i) => { if (exportNames.indexOf(name, i + 1) !== -1) throw new ERR_INVALID_ARG_VALUE(`exportNames.${name}`, name, 'is duplicated'); });
    validateFunction(evaluateCallback, 'evaluateCallback');
    validateObject(options, 'options');
    const { context, identifier } = options;
    let self;
    super({ context, identifier, create: (key, name, realm) => sys.newSyntheticModule(key, exportNames, () => evaluateCallback.call(self), realm) });
    self = this;
    this[kRecord].names = new Set(exportNames);
    sys.linkModule(this[kRecord].id);
  }

  link() { validateThisInternalField(this, kRecord, 'SyntheticModule'); }
  async [kLink]() { /* no dependencies */ }

  setExport(name, value) {
    validateThisInternalField(this, kRecord, 'SyntheticModule');
    validateString(name, 'name');
    if (stateOf(this[kRecord]).status < LINKED) throw new ERR_VM_MODULE_STATUS('must be linked');
    if (!this[kRecord].names.has(name)) throw new ReferenceError(`Export '${name}' is not defined in module`);
    sys.setSyntheticExport(this[kRecord].id, name, value);
  }
}

/** What import(), or import.source(), yields for the result of an importModuleDynamically callback. */
function namespaceOf(m, ofSource = false) {
  if (m !== null && typeof m === 'object' && sys.kindOf(m) === 'Module') return m;
  if (!isModule(m)) throw new ERR_VM_MODULE_NOT_MODULE();
  if (ofSource) throw new ERR_SOURCE_PHASE_NOT_DEFINED(m.identifier); // only WebAssembly has one
  if (m.status === 'errored') throw m.error;
  return m.namespace;
}
void UNLINKED; void LINKING; void EVALUATED;

module.exports = { Module, SourceTextModule, SyntheticModule, namespaceOf };
