'use strict';
// The read-eval-print loop: a readline interface whose lines are run as code.
const { AsyncLocalStorage } = require('async_hooks');
const { Interface } = require('readline');
const { inspect, isError } = require('internal/inspect');
const { Module, makeRequire } = require('internal/modules/cjs/loader');
const { pendingDeprecate, defineLazy, lazyGlobals } = require('internal/util');
const { getOption } = require('internal/options');
const { validateFunction, validateObject } = require('internal/validators');
const { commonPrefix } = require('internal/readline/keys');
const { kMultilinePrompt } = require('internal/readline/interface');
const { kStandalone, kSetEditorMode, builtinLibs, globalBuiltins, resourceName, modulePaths } = require('internal/repl/shared');
const { LastMatch, Recoverable, isValidSyntax, compile, cleanStack } = require('internal/repl/evaluate');
const { codes: { ERR_INVALID_ARG_VALUE, ERR_INVALID_REPL_EVAL_CONFIG, ERR_INVALID_REPL_INPUT, ERR_INVALID_STATE, ERR_SCRIPT_EXECUTION_INTERRUPTED }, withoutStack } = require('internal/errors');
const { _continueLine, _insertString, _lastCommandErrored, _previousKey, _sawKeyPress, _setRawMode } = require('internal/readline/keys').names;

const REPL_MODE_SLOPPY = Symbol('repl-sloppy'), REPL_MODE_STRICT = Symbol('repl-strict');

const writer = (value) => inspect(value, writer.options);
writer.options = { ...inspect.defaultOptions, showProxy: true };

// ---- errors of evaluated code, also when they are thrown later

const current = new AsyncLocalStorage(); // the REPL whose code is running
let capturing = false;
function captureErrors() {
  if (capturing) return;
  capturing = true;
  process.addUncaughtExceptionCaptureCallback((err) => {
    const repl = current.getStore();
    return repl !== undefined && repl._handleError(err) !== 'unhandled';
  });
}

/** Code at the prompt may not take over the errors that the REPL shows. */
function onNewListener(event) {
  if (event === 'uncaughtException' && current.getStore() !== undefined) throw new ERR_INVALID_REPL_INPUT('Listeners for `uncaughtException` cannot be used in the REPL');
}
let guests = 0;
const addGuard = () => { if (guests++ === 0) process.prependListener('newListener', onNewListener); };
const removeGuard = () => { if (--guests === 0) process.removeListener('newListener', onNewListener); };

/** Built-in modules as globals, loaded when used and replaceable like undeclared variables. */
function addLibraries(context) {
  const load = new Module('<REPL>');
  for (const name of Module.builtinModules) {
    if (name[0] === '_' || name.includes('/') || name.startsWith('node:') || Object.hasOwn(context, name)) continue;
    const set = (value) => { delete context[name]; context[name] = value; };
    const define = (get) => Object.defineProperty(context, name, { __proto__: null, get, set, configurable: true, enumerable: false });
    define(() => {
      const lib = load.require(name);
      try { define(() => lib); } catch { /* it was fixed meanwhile */ }
      return lib;
    });
  }
}

const deprecatedAlias = (name) => {
  const message = 'repl.inputStream and repl.outputStream are deprecated. Use repl.input and repl.output instead';
  return {
    __proto__: null, enumerable: false, configurable: true,
    get: pendingDeprecate(function() { return this[name]; }, message, 'DEP0141'),
    set: pendingDeprecate(function(value) { this[name] = value; }, message, 'DEP0141'),
  };
};
const aliases = { inputStream: deprecatedAlias('input'), outputStream: deprecatedAlias('output') };

class REPLServer extends Interface {
  constructor(prompt, stream, eval_, useGlobal, ignoreUndefined, replMode) {
    let options = {};
    if (prompt !== null && typeof prompt === 'object') {
      options = { ...prompt };
      stream = options.stream || options.socket;
      ({ prompt, eval: eval_, useGlobal, ignoreUndefined, replMode } = options);
    }
    if (!options.input && !options.output) {
      stream ||= process;
      options.input = stream.stdin || stream;
      options.output = stream.stdout || stream;
    }
    const terminal = !!(options.terminal === undefined ? options.output.isTTY : options.terminal);
    if (terminal && options.useColors === undefined) options.useColors = require('internal/tty').shouldColorize(options.output);
    const completer = (text, callback) => require('internal/repl/completion').complete(this, text, this.editorMode ? this.completeOnEditorMode(callback) : callback);
    super({
      input: options.input, output: options.output, terminal, prompt, historySize: options.historySize,
      completer: options.completer || completer,
      colorize: options.useColors ? require('internal/repl/tokens').highlight : undefined,
    });
    Object.defineProperties(this, aliases);
    if (options.domain !== undefined) throw new ERR_INVALID_ARG_VALUE('options.domain', options.domain, 'is no longer supported');

    this.allowBlockingCompletions = !!options.allowBlockingCompletions;
    this.useColors = !!options.useColors;
    this.useGlobal = !!useGlobal;
    this.ignoreUndefined = !!ignoreUndefined;
    this.replMode = replMode || REPL_MODE_SLOPPY;
    this.breakEvalOnSigint = !!options.breakEvalOnSigint;
    this.underscoreAssigned = this.underscoreErrAssigned = false;
    this.last = this.lastError = undefined;
    this.editorMode = false;
    this[_lastCommandErrored] = false;
    this._isStandalone = !!options[kStandalone];
    this._userErrorHandler = options.handleError;
    // the default eval only
    if (this.breakEvalOnSigint && eval_) throw new ERR_INVALID_REPL_EVAL_CONFIG();
    if (this._isStandalone) module.exports.repl = this;
    else {
      addGuard();
      this.once('exit', removeGuard);
    }
    captureErrors();

    this._suggests = terminal && process.env.TERM !== 'dumb' && (options.preview === undefined ? !eval_ : !!options.preview);
    this._clearing = this._loading = false;
    this._sawSigint = this._sawCtrlD = false;
    this._lastMatch = new LastMatch();
    this.#extendEditor();
    this._queue = null; // keys and events that came while awaiting a result
    this._stopWaiting = null; // stops waiting for the result

    const evaluate = eval_ || ((...args) => this.#defaultEval(...args));
    this.eval = (code, context, file, callback) => { current.run(this, () => { evaluate(code, context, file, callback); }); };
    this.clearBufferedCommand();
    this.resetContext();
    this.commands = { __proto__: null };
    require('internal/repl/commands').defineCommands(this);

    this.writer = options.writer || module.exports.writer;
    if (this.writer === writer) {
      writer.options.colors = this.useColors;
      if (this._isStandalone) {
        Object.defineProperty(inspect, 'replDefaults', {
          __proto__: null, enumerable: true, configurable: true,
          get() { return writer.options; },
          set(value) { validateObject(value, 'options'); Object.assign(writer.options, value); },
        });
      }
    }

    this.on('close', () => { if (this._queue !== null) this._queue.push(['close']); else this.emit('exit'); });
    this.on('SIGINT', this.#onSigint);
    this.on('line', this.#onInput);
    this.on('SIGCONT', () => {
      if (!this.editorMode) { this.displayPrompt(true); return; }
      this.output.write(`${this._initialPrompt}.editor\n// Entering editor mode (Ctrl+D to finish, Ctrl+C to cancel)\n${this._buffered}\n`);
      this.prompt(true);
    });

    // keys pass through the search, the editor mode and the queue on their way to the line editor
    const search = require('internal/repl/search').reverseSearch(this), edit = this._ttyWrite;
    if (this._suggests) this._preview = new (require('internal/repl/preview').Preview)(this);
    this._ttyWrite = (string, key) => this.#onKey(string, key ?? {}, search, (s, k) => edit.call(this, s, k));
    this.displayPrompt();
  }

  // ---- evaluation

  #defaultEval(input, context, file, callback) {
    let script;
    if (input === '\n') { callback(null); return; }
    try {
      script = compile(input, file, { strict: this.replMode === REPL_MODE_STRICT, allowAwait: getOption('--experimental-repl-await') !== false });
    } catch (err) { callback(err); return; }
    let result;
    const raw = this.breakEvalOnSigint && this[_setRawMode](false); // Ctrl+C has to become a signal
    this._lastMatch.restore();
    try {
      result = script.run(this.useGlobal ? null : context, this.breakEvalOnSigint);
      this._lastMatch.save();
    } catch (err) {
      if (process.domain?.listenerCount('error') > 0) process.domain.emit('error', err); else this._handleError(err);
      return;
    } finally {
      if (this.breakEvalOnSigint) this[_setRawMode](raw);
    }
    if (script.isAsync) this.#awaitResult(result, callback); else callback(null, result);
  }

  async #awaitResult(promise, callback) {
    this._queue ??= []; // (several lines may come at once, and be waited for together)
    try {
      if (this.breakEvalOnSigint) {
        promise = Promise.race([promise, new Promise((resolve, reject) => {
          this._stopWaiting = () => {
            reject(withoutStack(() => new ERR_SCRIPT_EXECUTION_INTERRUPTED()));
          };
        })]);
      }
      const result = await promise;
      this._lastMatch.save();
      callback(null, result[0]);
    } catch (err) {
      this._handleError(err, true);
    } finally {
      this._stopWaiting = null;
      this.#replay();
    }
  }

  /** Handles what came while waiting, until something has to be waited for again. */
  #replay() {
    const waiting = this._queue, enabled = this.isCompletionEnabled;
    if (waiting === null) return;
    this._queue = null;
    while (waiting.length > 0 && this._queue === null) {
      const [type, string, key, completion] = waiting.shift();
      if (type === 'close') { this.emit('exit'); continue; }
      this.isCompletionEnabled = completion;
      this._ttyWrite(string, key);
    }
    this._queue?.push(...waiting);
    this.isCompletionEnabled = enabled;
  }

  // ---- input

  #onKey(string, key, search, edit) {
    if (this._queue !== null && !(this.breakEvalOnSigint && key.ctrl && key.name === 'c')) {
      this._queue.push(['key', string, key, this.isCompletionEnabled]);
      return;
    }
    if (!this.editorMode || !this.terminal) {
      if (key.ctrl && key.name === 'd' && this.cursor === 0 && this.line.length === 0) this.clearLine(); // about to exit
      this._preview?.clear(key);
      if (search(string, key)) return;
      edit(string, key);
      this._preview?.show(key.name !== 'escape');
      return;
    }
    if (key.ctrl && !key.shift) {
      if (key.name === 'n' || key.name === 'p') return; // there is no history while editing
      if (key.name === 'd') {
        this[kSetEditorMode](false);
        this._sawCtrlD = true;
        key = { name: 'return' };
      }
    } else if (key.name === 'up' || key.name === 'down') return;
    else if (key.name === 'tab') this[_previousKey] = null; // a second tab would list all names
    edit(string, key);
  }

  #onSigint() {
    if (this._stopWaiting !== null) { this._stopWaiting(); return; }
    const empty = this.line.length === 0;
    this.clearLine();
    this[kSetEditorMode](false);
    const idle = empty && !this._buffered;
    if (idle && this._sawSigint) {
      this._sawSigint = false;
      this.close();
      return;
    }
    if (idle) this.output.write('(To exit, press Ctrl+C again or Ctrl+D or type .exit)\n');
    this._sawSigint = idle;
    this.clearBufferedCommand();
    this.displayPrompt();
  }

  #onInput(line) {
    line ||= '';
    this._sawSigint = false;
    if (this.editorMode) {
      this._buffered += `${line}\n`;
      const indent = this[_sawKeyPress] && !this._loading ? /^\s+/.exec(line)?.[0] : undefined;
      if (indent !== undefined) {
        this.write(indent);
        this.line = indent;
        this.cursor = indent.length;
      }
      this.lines.push(line);
      return;
    }
    const text = line.trim();
    if (text[0] === '.' && text[1] !== '.' && Number.isNaN(Number.parseFloat(text))) {
      const [, name, rest] = /^\.([^\s]+)\s*(.*)$/.exec(text) ?? [];
      const command = this.commands[name];
      if (command) { command.action.call(this, rest); return; }
      if (!this._buffered) {
        this.output.write('Invalid REPL keyword\n');
        this.#finish(line, null);
        return;
      }
    }
    this.eval(`${this._buffered}${line}\n`, this.context, resourceName(), (...result) => this.#finish(line, ...result));
  }

  /** Shows the result of `line`; `result` is empty when there is nothing to show. */
  #finish(line, err, ...result) {
    this.lines.push(line);
    if (err && !this._buffered && line.trim().startsWith('npm ') && !(err instanceof Recoverable)) {
      this.output.write('npm should be run outside of the Node.js REPL, in your normal shell.\n(Press Ctrl+D to exit.)\n');
      this.displayPrompt();
      return;
    }
    if (err instanceof Recoverable && !this._sawCtrlD) {
      if (this.terminal) this[_continueLine]();
      else {
        this._buffered += `${line}\n`;
        this.displayPrompt();
      }
      return;
    }
    if (err && process.domain) { process.domain.emit('error', err.err || err); process.domain.exit(); return; }
    if (err) this._handleError(err.err || err);
    this[_lastCommandErrored] = Boolean(err);
    this.clearBufferedCommand();
    this._sawCtrlD = false;
    if (err) return;
    if (result.length > 0 && (!this.ignoreUndefined || result[0] !== undefined)) {
      if (!this.underscoreAssigned) this.last = result[0];
      this.output.write(`${this.writer(result[0])}\n`);
    }
    if (!this.closed) this.displayPrompt();
  }
  setupHistory(config = {}, callback) {
    const options = typeof config === 'string' ? { filePath: config } : config;
    if (typeof callback === 'function') options.onHistoryFileLoaded = callback;
    this.setupHistoryManager(options);
  }
  #afterError() {
    this.clearBufferedCommand();
    if (!this.closed) this.displayPrompt();
  }

  /** Makes the line editor work together with the previews and completions. */
  #extendEditor() {
    const { _refreshLine: refreshLine, _moveCursor: moveCursor, clearLine } = this;
    this._refreshLine = () => {
      this._preview?.forget(); // everything below is cleared
      Reflect.apply(refreshLine, this, []);
      this._preview?.show();
    };
    /** Moving on at the end of the line adds what all completions have in common. */
    this._moveCursor = (distance) => {
      const to = this.cursor + distance;
      Reflect.apply(moveCursor, this, [distance]);
      if (to <= this.line.length || !this._suggests || this._clearing) return;
      const { line } = this;
      this.completer(line, (err, result) => {
        if (err || this.line !== line || !result[0]?.length) return;
        const shared = commonPrefix(result[0].filter(Boolean)), typed = result[1].length;
        if (shared.length > typed) this[_insertString](shared.slice(typed));
      });
    };
    this.clearLine = () => {
      this._clearing = true;
      Reflect.apply(clearLine, this, []);
      this._clearing = false;
    };
  }

  // ---- the interface for programs

  clearBufferedCommand() { this._buffered = ''; }
  [kSetEditorMode](on) {
    this.editorMode = on;
    super.setPrompt(on ? '' : this._initialPrompt);
  }

  _handleError(err, awaited = false) {
    if (this._userErrorHandler) {
      const state = this._userErrorHandler(err);
      if (!['ignore', 'print', 'unhandled'].includes(state)) {
        throw new ERR_INVALID_STATE(`External REPL error handler must return either "ignore", "print", or "unhandled", but received: ${state}`);
      }
      if (state === 'ignore') return undefined;
      if (state === 'unhandled') return state;
    }
    let text;
    if (typeof err === 'object' && err !== null && isError(err)) {
      cleanStack(err, this.lines.at(-1) ?? '', awaited);
      text = this.writer(err).replace(/^\[([^]*)\]$/, '$1');
    }
    if (!this.underscoreErrAssigned) this.lastError = err;
    if (this._isStandalone && process.listenerCount('uncaughtException') !== 0) {
      process.nextTick(() => {
        process.emit('uncaughtException', err);
        this.#afterError();
      });
      return undefined;
    }
    text ??= this.writer(err);
    const lines = text.split(/(?<=\n)/), at = lines.findIndex((line) => /^\[?([A-Z][a-z0-9_]*)*Error/.test(line));
    if (at === -1) text = `Uncaught${lines.length === 1 ? ' ' : ':\n'}${text}`;
    else {
      lines[at] = `Uncaught${writer.options.breakLength >= lines[at].length ? ' ' : ':\n'}${lines[at]}`;
      text = lines.join('');
    }
    this.output.write(text.endsWith('\n') ? text : `${text}\n`);
    this.#afterError();
    return undefined;
  }

  /** Closes once the history is in its file. */
  close() {
    const history = this.terminal ? this.historyManager : undefined;
    if (history?.isFlushing) {
      if (!this._closing) this.once('flushHistory', () => { this._closing = false; this.close(); });
      this._closing = true;
      return;
    }
    if (history?.isOpen) { history.close().then(() => super.close()); return; }
    process.nextTick(() => super.close());
  }

  createContext() {
    let context = globalThis;
    if (!this.useGlobal) {
      const vm = require('vm'), known = globalBuiltins();
      context = vm.createContext(vm.constants.DONT_CONTEXTIFY);
      for (const name of Object.getOwnPropertyNames(globalThis)) {
        if (known.has(name)) continue;
        if (lazyGlobals.has(name)) defineLazy(context, name, () => globalThis[name], lazyGlobals.get(name));
        else Object.defineProperty(context, name, { __proto__: null, ...Object.getOwnPropertyDescriptor(globalThis, name) });
      }
      context.global = context;
      const { Console } = require('console');
      Object.defineProperty(context, 'console', { __proto__: null, configurable: true, writable: true, value: new Console(this.output) });
    }
    const own = new Module('<repl>');
    own.paths = [...modulePaths(), ...Module.globalPaths];
    for (const [name, value] of [['module', own], ['require', makeRequire(own)]]) Object.defineProperty(context, name, { __proto__: null, configurable: true, writable: true, value });
    addLibraries(context);
    return context;
  }
  resetContext() {
    this.context = this.createContext();
    this.underscoreAssigned = this.underscoreErrAssigned = false;
    this.lines = [];
    this.lines.level = [];
    for (const [name, value, assigned] of [['_', 'last', 'underscoreAssigned'], ['_error', 'lastError', 'underscoreErrAssigned']]) {
      Object.defineProperty(this.context, name, {
        __proto__: null, configurable: true,
        get: () => this[value],
        set: (v) => {
          this[value] = v;
          if (this[assigned]) return;
          this[assigned] = true;
          this.output.write(`Expression assignment to ${name} now disabled.\n`);
        },
      });
    }
    this.emit('reset', this.context);
  }
  displayPrompt(preserveCursor) {
    super.setPrompt(this._buffered ? kMultilinePrompt : this._initialPrompt);
    this.prompt(preserveCursor);
  }
  setPrompt(prompt) {
    this._initialPrompt = prompt;
    super.setPrompt(prompt);
  }
  complete(...args) { this.completer(...args); }
  completeOnEditorMode(callback) {
    return (err, results) => {
      if (err) { callback(err); return; }
      const [names, typed = ''] = results, found = names.filter(Boolean);
      callback(null, [typed && found.length > 0 ? [commonPrefix(found)] : found, typed]);
    };
  }
  defineCommand(keyword, command) {
    if (typeof command === 'function') command = { action: command };
    else validateFunction(command.action, 'cmd.action');
    this.commands[keyword] = command;
  }
}

/** Shows a prompt for `source`, standard input and output by default. */
function start(prompt, source, eval_, useGlobal, ignoreUndefined, replMode) { return new REPLServer(prompt, source, eval_, useGlobal, ignoreUndefined, replMode); }

module.exports = { start, writer, REPLServer, REPL_MODE_SLOPPY, REPL_MODE_STRICT, Recoverable, isValidSyntax };
for (const [name, code] of [['builtinModules', 'DEP0191'], ['_builtinLibs', 'DEP0142']]) {
  const message = `repl.${name} is deprecated. Check module.builtinModules instead`;
  Object.defineProperty(module.exports, name, {
    __proto__: null, enumerable: false, configurable: true,
    get: pendingDeprecate(() => builtinLibs.list, message, code),
    set: pendingDeprecate((value) => { builtinLibs.list = value; }, message, code),
  });
}
