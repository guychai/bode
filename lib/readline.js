'use strict';
// Reading input line by line, with editing when it comes from a terminal.
const { AbortError } = require('internal/errors');
const { addAbortListener } = require('events');
const { promisify } = require('internal/util');
const { validateAbortSignal } = require('internal/validators');
const { Interface: Base } = require('internal/readline/interface');
const { cursorTo, moveCursor, clearLine, clearScreenDown, emitKeypressEvents } = require('internal/readline/keys');

/** Completers may return their result instead of passing it to a callback. */
const withCallback = (completer) => (typeof completer === 'function' && completer.length !== 2 ? (text, callback) => callback(null, completer(text)) : completer);

function Interface(input, output, completer, terminal) {
  if (!(this instanceof Interface)) return new Interface(input, output, completer, terminal);
  if (input?.input) {
    if (typeof input.completer === 'function' && input.completer.length !== 2) input.completer = withCallback(input.completer);
  } else completer = withCallback(completer);
  Reflect.apply(Base, this, [input, output, completer, terminal]);
  if (this.terminal && process.env.TERM === 'dumb') this._ttyWrite = dumbTtyWrite;
}
Object.setPrototypeOf(Interface.prototype, Base.prototype);
Object.setPrototypeOf(Interface, Base);
// these may be called, wrapped and replaced from outside
for (const name of ['_setRawMode', '_onLine', '_writeToOutput', '_addHistory', '_refreshLine', '_normalWrite', '_insertString', '_tabComplete', '_wordLeft', '_wordRight', '_deleteLeft',
  '_deleteRight', '_deleteWordLeft', '_deleteWordRight', '_deleteLineLeft', '_deleteLineRight', '_line', '_historyNext', '_historyPrev', '_getDisplayPos', '_moveCursor', '_ttyWrite']) Interface.prototype[name] = Base.prototype[name];
Interface.prototype._getCursorPos = Base.prototype.getCursorPos;

Interface.prototype.question = function question(query, options, callback) {
  if (typeof options === 'function') callback = options;
  const signal = options?.signal;
  if (signal) {
    validateAbortSignal(signal, 'options.signal');
    if (signal.aborted) return;
    const onAbort = () => this._cancelQuestion();
    const disposable = addAbortListener(signal, onAbort), given = callback;
    callback = (answer) => { disposable[Symbol.dispose](); return given?.(answer); };
  }
  if (typeof callback === 'function') this._ask(query, callback);
};
Interface.prototype.question[promisify.custom] = function question(query, options) {
  const signal = options?.signal, aborted = () => new AbortError(undefined, { cause: signal.reason });
  if (signal?.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    const disposable = signal && addAbortListener(signal, () => reject(aborted()));
    this.question(query, options, (answer) => { disposable?.[Symbol.dispose](); resolve(answer); });
  });
};

/** For TERM=dumb: no control sequences, so text is only ever added to the line. */
function dumbTtyWrite(s, key) {
  key ||= {};
  if (key.name === 'escape') return;
  if (this._sawReturnAt && key.name !== 'enter') this._sawReturnAt = 0;
  if (key.ctrl && key.name === 'c') {
    if (this.listenerCount('SIGINT') > 0) this.emit('SIGINT'); else this.close();
  } else if (key.ctrl && key.name === 'd') this.close();
  else if (key.name === 'return' || key.name === 'enter') this._plainKey(s, key);
  else if (typeof s === 'string' && s) {
    this.line += s;
    this.cursor += s.length;
    this._writeToOutput(s);
  }
}

function createInterface(input, output, completer, terminal) { return new Interface(input, output, completer, terminal); }

module.exports = { Interface, clearLine, clearScreenDown, createInterface, cursorTo, emitKeypressEvents, moveCursor, promises: require('readline/promises') };
