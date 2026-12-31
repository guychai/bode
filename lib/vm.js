'use strict';
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { validateArray, validateBoolean, validateBuffer, validateInt32, validateObject, validateOneOf, validateString, validateStringArray, validateUint32,
  kValidateObjectAllowArray, kValidateObjectAllowNullable } = require('internal/validators');
const { emitExperimentalWarning, kEmptyObject } = require('internal/util');
const internal = require('internal/vm');
const { makeCachedData, tookCachedData } = require('internal/vm_cache');
const { ContextifyScript } = require('internal/binding/contextify');

const kParsingContext = Symbol('script parsing context');

function isContext(object) {
  validateObject(object, 'object', kValidateObjectAllowArray);
  return internal.isContext(object);
}

class Script extends ContextifyScript {
  constructor(code, options = kEmptyObject) {
    code = `${code}`;
    if (typeof options === 'string') options = { filename: options };
    else validateObject(options, 'options');
    const { filename = 'evalmachine.<anonymous>', lineOffset = 0, columnOffset = 0, cachedData, produceCachedData = false, importModuleDynamically } = options;
    validateString(filename, 'options.filename');
    validateInt32(lineOffset, 'options.lineOffset');
    validateInt32(columnOffset, 'options.columnOffset');
    if (cachedData !== undefined) validateBuffer(cachedData, 'options.cachedData');
    validateBoolean(produceCachedData, 'options.produceCachedData');
    const key = internal.dynamicImportKey(importModuleDynamically, filename);
    super(code, filename, lineOffset, columnOffset, cachedData, produceCachedData, key);
    if (typeof importModuleDynamically === 'function') internal.setCallbacks(key, { callback: importModuleDynamically, referrer: this });
  }
  runInThisContext(options) {
    const { breakOnSigint, args } = getRunInContextArgs(null, options);
    if (breakOnSigint && process.listenerCount('SIGINT') > 0) return sigintHandlersWrap(super.runInContext, this, args);
    return super.runInContext(...args);
  }
  runInContext(contextifiedObject, options) {
    validateContext(contextifiedObject);
    const { breakOnSigint, args } = getRunInContextArgs(contextifiedObject, options);
    if (breakOnSigint && process.listenerCount('SIGINT') > 0) return sigintHandlersWrap(super.runInContext, this, args);
    return super.runInContext(...args);
  }
  runInNewContext(contextObject, options) {
    const context = createContext(contextObject, getContextOptions(options));
    return this.runInContext(context, options);
  }
}

function validateContext(contextifiedObject) {
  if (!isContext(contextifiedObject)) throw new ERR_INVALID_ARG_TYPE('contextifiedObject', 'vm.Context', contextifiedObject);
}

function getRunInContextArgs(contextifiedObject, options = kEmptyObject) {
  validateObject(options, 'options');
  let { timeout } = options;
  if (timeout === undefined) timeout = -1;
  else validateUint32(timeout, 'options.timeout', true);
  const { displayErrors = true, breakOnSigint = false } = options;
  validateBoolean(displayErrors, 'options.displayErrors');
  validateBoolean(breakOnSigint, 'options.breakOnSigint');
  return { breakOnSigint, args: [contextifiedObject, timeout, displayErrors, breakOnSigint] };
}

function getContextOptions(options) {
  if (!options) return {};
  const contextOptions = { name: options.contextName, origin: options.contextOrigin, codeGeneration: undefined, microtaskMode: options.microtaskMode };
  if (contextOptions.name !== undefined) validateString(contextOptions.name, 'options.contextName');
  if (contextOptions.origin !== undefined) validateString(contextOptions.origin, 'options.contextOrigin');
  if (options.contextCodeGeneration !== undefined) {
    validateObject(options.contextCodeGeneration, 'options.contextCodeGeneration');
    const { strings, wasm } = options.contextCodeGeneration;
    if (strings !== undefined) validateBoolean(strings, 'options.contextCodeGeneration.strings');
    if (wasm !== undefined) validateBoolean(wasm, 'options.contextCodeGeneration.wasm');
    contextOptions.codeGeneration = { strings, wasm };
  }
  if (options.microtaskMode !== undefined) validateString(options.microtaskMode, 'options.microtaskMode');
  return contextOptions;
}

let defaultContextNameIndex = 1;
function createContext(contextObject = {}, options = kEmptyObject) {
  if (contextObject !== internal.DONT_CONTEXTIFY && isContext(contextObject)) return contextObject;
  validateObject(options, 'options');
  const { name = `VM Context ${defaultContextNameIndex++}`, origin, codeGeneration, microtaskMode, importModuleDynamically } = options;
  validateString(name, 'options.name');
  if (origin !== undefined) validateString(origin, 'options.origin');
  if (codeGeneration !== undefined) validateObject(codeGeneration, 'options.codeGeneration');
  let strings = true, wasm = true;
  if (codeGeneration !== undefined) {
    ({ strings = true, wasm = true } = codeGeneration);
    validateBoolean(strings, 'options.codeGeneration.strings');
    validateBoolean(wasm, 'options.codeGeneration.wasm');
  }
  validateOneOf(microtaskMode, 'options.microtaskMode', ['afterEvaluate', undefined]);
  const key = internal.dynamicImportKey(importModuleDynamically, name);
  const context = internal.makeContext(contextObject, strings, microtaskMode === 'afterEvaluate', key, wasm, name, origin);
  if (typeof importModuleDynamically === 'function') internal.setCallbacks(key, { callback: importModuleDynamically, referrer: context });
  return context;
}

const createScript = (code, options) => new Script(code, options);
Object.defineProperty(createScript, 'name', { value: 'createScript' });

/** Runs `fn` without the program's SIGINT listeners, which would keep the signal from it. */
function sigintHandlersWrap(fn, thisArg, args) {
  const listeners = process.rawListeners('SIGINT');
  process.removeAllListeners('SIGINT');
  try { return fn.apply(thisArg, args); } finally { for (const l of listeners) process.addListener('SIGINT', l); }
}

function runInContext(code, contextifiedObject, options) {
  validateContext(contextifiedObject);
  options = typeof options === 'string' ? { filename: options, [kParsingContext]: contextifiedObject } : { ...options, [kParsingContext]: contextifiedObject };
  return createScript(code, options).runInContext(contextifiedObject, options);
}
function runInNewContext(code, contextObject, options) {
  if (typeof options === 'string') options = { filename: options };
  contextObject = createContext(contextObject, getContextOptions(options));
  options = { ...options, [kParsingContext]: contextObject };
  return createScript(code, options).runInNewContext(contextObject, options);
}
function runInThisContext(code, options) {
  if (typeof options === 'string') options = { filename: options };
  return createScript(code, options).runInThisContext(options);
}

function compileFunction(code, params, options = kEmptyObject) {
  validateString(code, 'code');
  validateObject(options, 'options');
  if (params !== undefined) validateStringArray(params, 'params');
  const { filename = '', columnOffset = 0, lineOffset = 0, cachedData = undefined, produceCachedData = false, parsingContext = undefined, contextExtensions = [], importModuleDynamically } = options;
  validateString(filename, 'options.filename');
  validateInt32(columnOffset, 'options.columnOffset');
  validateInt32(lineOffset, 'options.lineOffset');
  if (cachedData !== undefined) validateBuffer(cachedData, 'options.cachedData');
  validateBoolean(produceCachedData, 'options.produceCachedData');
  if (parsingContext !== undefined && (typeof parsingContext !== 'object' || parsingContext === null || !isContext(parsingContext))) {
    throw new ERR_INVALID_ARG_TYPE('options.parsingContext', 'Context', parsingContext);
  }
  validateArray(contextExtensions, 'options.contextExtensions');
  contextExtensions.forEach((extension, i) => validateObject(extension, `options.contextExtensions[${i}]`, kValidateObjectAllowNullable));
  const key = internal.dynamicImportKey(importModuleDynamically, filename);
  const scopes = contextExtensions.filter((e) => e !== null);
  let fn = sys.compileFunction(code, filename, params === undefined ? '' : params.join(', '), key, internal.realmOf(parsingContext), lineOffset, columnOffset, scopes.length, cachedData);
  const rejected = cachedData !== undefined && !tookCachedData(cachedData, code);
  if (scopes.length > 0) fn = fn(...scopes);
  if (typeof importModuleDynamically === 'function') internal.setCallbacks(key, { callback: importModuleDynamically, referrer: fn });
  if (produceCachedData) {
    fn.cachedDataProduced = true;
    fn.cachedData = makeCachedData(fn, code);
  }
  if (cachedData !== undefined) fn.cachedDataRejected = rejected;
  return fn;
}

function measureMemory(options = kEmptyObject) {
  emitExperimentalWarning('vm.measureMemory');
  validateObject(options, 'options');
  const { mode = 'summary', execution = 'default' } = options;
  validateOneOf(mode, 'options.mode', ['summary', 'detailed']);
  validateOneOf(execution, 'options.execution', ['default', 'eager']);
  const { promise, resolve } = Promise.withResolvers();
  const measure = () => {
    const used = process.memoryUsage().heapUsed;
    const share = () => ({ jsMemoryEstimate: used, jsMemoryRange: [used, used] });
    resolve(mode === 'summary' ? { total: share() } : { total: share(), current: share(), other: Array.from({ length: internal.liveContexts() }, share) });
  };
  if (execution === 'eager') setImmediate(measure);
  else setTimeout(measure, 10);
  return promise;
}

const constants = Object.freeze({ __proto__: null, USE_MAIN_CONTEXT_DEFAULT_LOADER: internal.USE_MAIN_CONTEXT_DEFAULT_LOADER, DONT_CONTEXTIFY: internal.DONT_CONTEXTIFY });

module.exports = { Script, createContext, createScript, runInContext, runInNewContext, runInThisContext, isContext, compileFunction, measureMemory, constants };
function addModules() {
  if (!require('internal/options').getOption('--experimental-vm-modules') || module.exports.Module !== undefined) return;
  const { Module, SourceTextModule, SyntheticModule } = require('internal/vm_module');
  Object.assign(module.exports, { Module, SourceTextModule, SyntheticModule });
}
addModules();
require('internal/moment').holds({ renew: addModules });
