'use strict';
const { AbortError, codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { addAbortListener } = require('events');
const { validateAbortSignal, validateBoolean, validateInteger } = require('internal/validators');
const { isWritable } = require('internal/streams/utils');
const { Interface: Base } = require('internal/readline/interface');
const { kClear, toColumn, toRelative, toErase } = require('internal/readline/keys');
const { _ask, _cancelQuestion, _completed, _completionFailed, _questionReject, _tabComplete } = require('internal/readline/keys').names;

class Interface extends Base {
  question(query, options = {}) {
    return new Promise((resolve, reject) => {
      const signal = options?.signal;
      let done = resolve;
      if (signal) {
        validateAbortSignal(signal, 'options.signal');
        const aborted = () => reject(new AbortError(undefined, { cause: signal.reason }));
        if (signal.aborted) { aborted(); return; }
        const onAbort = () => { this[_cancelQuestion](); aborted(); };
        const disposable = addAbortListener(signal, onAbort);
        done = (answer) => { disposable[Symbol.dispose](); resolve(answer); };
      }
      this[_questionReject] = reject;
      this[_ask](query, done);
    });
  }
  /** Completers may return a promise. */
  async [_tabComplete](again) {
    this.pause();
    let result;
    try { result = await this.completer(this.line.slice(0, this.cursor)); } catch (err) { this[_completionFailed](err); return; } finally { this.resume(); }
    this[_completed](again, result);
  }
}

/** Collects terminal commands and writes them together. */
class Readline {
  #stream; #autoCommit = false; #todo = [];
  constructor(stream, options = undefined) {
    if (!isWritable(stream)) throw new ERR_INVALID_ARG_TYPE('stream', 'Writable', stream);
    this.#stream = stream;
    if (options?.autoCommit != null) { validateBoolean(options.autoCommit, 'options.autoCommit'); this.#autoCommit = options.autoCommit; }
  }
  #add(data) {
    if (this.#autoCommit) process.nextTick(() => this.#stream.write(data)); else this.#todo.push(data);
    return this;
  }
  cursorTo(x, y = undefined) {
    validateInteger(x, 'x');
    if (y != null) validateInteger(y, 'y');
    return this.#add(toColumn(x, y));
  }
  moveCursor(dx, dy) {
    if (!dx && !dy) return this;
    validateInteger(dx, 'dx');
    validateInteger(dy, 'dy');
    return this.#add(toRelative(dx, dy));
  }
  clearLine(dir) { validateInteger(dir, 'dir', -1, 1); return this.#add(toErase(dir)); }
  clearScreenDown() { return this.#add(kClear.down); }
  commit() { return new Promise((resolve) => { this.#stream.write(this.#todo.join(''), resolve); this.#todo = []; }); }
  rollback() { this.#todo = []; return this; }
}

function createInterface(input, output, completer, terminal) { return new Interface(input, output, completer, terminal); }

module.exports = { Interface, Readline, createInterface };
