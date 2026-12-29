'use strict';
// node:wasi: runs programs for the WebAssembly System Interface (preview 1).
const { codes: { ERR_INVALID_ARG_VALUE, ERR_WASI_ALREADY_STARTED } } = require('internal/errors');
const { validateArray, validateBoolean, validateFunction, validateInt32, validateObject, validateString, validateUndefined } = require('internal/validators');
const { emitExperimentalWarning, kEmptyObject } = require('internal/util');
const { WASI: System } = require('internal/wasi');

const kBindingName = Symbol('kBindingName'), kSetMemory = Symbol('kSetMemory'), kStarted = Symbol('kStarted'), kExitCode = Symbol('kExitCode'), kInstance = Symbol('kInstance');
const moduleNames = { __proto__: null, unstable: 'wasi_unstable', preview1: 'wasi_snapshot_preview1' };

emitExperimentalWarning('WASI');

class WASI {
  constructor(options = kEmptyObject) {
    validateObject(options, 'options');
    validateString(options.version, 'options.version');
    if (moduleNames[options.version] === undefined) throw new ERR_INVALID_ARG_VALUE('options.version', options.version, 'unsupported WASI version');
    this[kBindingName] = moduleNames[options.version];

    if (options.args !== undefined) validateArray(options.args, 'options.args');
    const args = (options.args || []).map(String);
    if (options.env !== undefined) validateObject(options.env, 'options.env');
    const env = Object.entries(options.env ?? {}).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${value}`);
    if (options.preopens !== undefined) validateObject(options.preopens, 'options.preopens');
    const preopens = Object.entries(options.preopens ?? {}).map(([key, value]) => [key, String(value)]);
    const { stdin = 0, stdout = 1, stderr = 2 } = options;
    validateInt32(stdin, 'options.stdin', 0);
    validateInt32(stdout, 'options.stdout', 0);
    validateInt32(stderr, 'options.stderr', 0);

    const system = new System(args, env, preopens, [stdin, stdout, stderr]);
    for (const name of Object.keys(System.prototype)) system[name] = system[name].bind(system);

    if (options.returnOnExit !== undefined) validateBoolean(options.returnOnExit, 'options.returnOnExit');
    if (options.returnOnExit !== false) system.proc_exit = wasiReturnOnProcExit.bind(this);

    this[kSetMemory] = system._setMemory;
    delete system._setMemory;
    this.wasiImport = system;
    this[kStarted] = false;
    this[kExitCode] = 0;
    this[kInstance] = undefined;
  }

  finalizeBindings(instance, { memory = instance?.exports?.memory } = kEmptyObject) {
    if (this[kStarted]) throw new ERR_WASI_ALREADY_STARTED();
    validateObject(instance, 'instance');
    validateObject(instance.exports, 'instance.exports');
    this[kSetMemory](memory);
    this[kInstance] = instance;
    this[kStarted] = true;
  }

  /** Runs a command: a module that exports _start and no _initialize. */
  start(instance) {
    this.finalizeBindings(instance);
    const { _start, _initialize } = this[kInstance].exports;
    validateFunction(_start, 'instance.exports._start');
    validateUndefined(_initialize, 'instance.exports._initialize');
    try { _start(); } catch (err) { if (err !== kExitCode) throw err; }
    return this[kExitCode];
  }

  /** Prepares a reactor: a module that exports no _start, and maybe _initialize. */
  initialize(instance) {
    this.finalizeBindings(instance);
    const { _start, _initialize } = this[kInstance].exports;
    validateUndefined(_start, 'instance.exports._start');
    if (_initialize !== undefined) {
      validateFunction(_initialize, 'instance.exports._initialize');
      _initialize();
    }
  }

  getImportObject() { return { [this[kBindingName]]: this.wasiImport }; }
}

/** proc_exit when the program is to return to whoever started it: the symbol unwinds its frames. */
function wasiReturnOnProcExit(code) {
  this[kExitCode] = code;
  throw kExitCode;
}

module.exports = { WASI };
