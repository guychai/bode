'use strict';
// The line editor shared by readline, readline/promises and the REPL.
const EventEmitter = require('events');
const { StringDecoder } = require('string_decoder');
const { AbortError, codes: { ERR_INVALID_ARG_VALUE, ERR_USE_AFTER_CLOSE } } = require('internal/errors');
const { validateAbortSignal, validateString, validateUint32 } = require('internal/validators');
const { inspect, getStringWidth, stripVTControlCharacters } = require('internal/inspect');
const { cursorTo, moveCursor, clearScreenDown, charLengthLeft, charLengthAt, commonPrefix, emitKeypressEvents } = require('internal/readline/keys');
const { History } = require('internal/repl/history');
const {
  _addHistory, _ask, _beforeEdit, _browse, _cancelQuestion, _colored, _colorize, _completed, _completionFailed, _continueLine, _decoder, _deleteLeft, _deleteLineLeft,
  _deleteLineRight, _deleteRight, _deleteWordLeft, _deleteWordRight, _entered, _erase, _getDisplayPos, _historyNext, _historyPrev, _insertString, _interrupt,
  _isMultiline, _kill, _killRing, _killRingCursor, _lastCommandErrored, _line, _line_buffer, _lines, _moveCursor, _normalWrite, _oldPrompt, _onLine, _plainKey,
  _previousKey, _prompt, _questionCallback, _questionReject, _redoStack, _refreshLine, _sawKeyPress, _sawReturnAt, _search, _setLine, _setRawMode, _splice, _suspend,
  _tabComplete, _toRow, _travel, _ttyWrite, _undoStack, _vertical, _wantedColumn, _wordBefore, _wordLeft, _wordRight, _writeToOutput, _yank, _yankPop, _yanking,
} = require('internal/readline/keys').names;

const lineEnding = /\r?\n|\r(?!\n)|\u2028|\u2029/g;
const kMaxUndo = 2048, kMaxKilled = 32, kMinCrlfDelay = 100;
const kMultilinePrompt = '| ';

function InterfaceConstructor(input, output, completer, terminal) {
  this[_sawReturnAt] = 0;
  this.isCompletionEnabled = true;
  this[_sawKeyPress] = false;
  this[_previousKey] = null;
  this.escapeCodeTimeout = 500;
  this.tabSize = 8;
  Reflect.apply(EventEmitter, this, []);
  let crlfDelay, prompt = '> ', signal, historyOptions = input;
  if (input?.input) {
    const options = input;
    ({ output, completer, terminal, signal, crlfDelay, input } = options);
    this[_colorize] = options.colorize;
    historyOptions = { size: options.historySize, history: options.history, removeHistoryDuplicates: options.removeHistoryDuplicates };
    if (options.tabSize !== undefined) { validateUint32(options.tabSize, 'tabSize', true); this.tabSize = options.tabSize; }
    if (options.prompt !== undefined) prompt = options.prompt;
    if (options.escapeCodeTimeout !== undefined) {
      if (!Number.isFinite(options.escapeCodeTimeout)) throw new ERR_INVALID_ARG_VALUE('input.escapeCodeTimeout', this.escapeCodeTimeout);
      this.escapeCodeTimeout = options.escapeCodeTimeout;
    }
    if (signal) validateAbortSignal(signal, 'options.signal');
  }
  this.setupHistoryManager(historyOptions);
  if (completer !== undefined && typeof completer !== 'function') throw new ERR_INVALID_ARG_VALUE('completer', completer);
  if (terminal === undefined && output != null) terminal = !!output.isTTY;

  this.line = '';
  this.output = output;
  this.input = input;
  this.crlfDelay = crlfDelay ? Math.max(kMinCrlfDelay, crlfDelay) : kMinCrlfDelay;
  this.completer = completer;
  this.terminal = !!terminal;
  this.setPrompt(prompt);
  this[_isMultiline] = false;
  this[_search] = null; // the start of the line that history entries have to share
  this[_undoStack] = [];
  this[_redoStack] = [];
  this[_killRing] = []; // texts deleted from the line, newest first; yank brings them back
  this[_killRingCursor] = 0;
  this[_wantedColumn] = -1; // where the cursor returns to after passing shorter lines

  const listeners = [[input, 'error', (err) => this.emit('error', err)]];
  const atEnd = (rest) => { if (typeof rest === 'string' && rest.length > 0) this.emit('line', rest); this.close(); };
  if (this.terminal) {
    this.cursor = 0;
    emitKeypressEvents(input, this);
    listeners.push([input, 'keypress', (s, key) => {
      this[_ttyWrite](s, key);
      // half of a surrogate pair shows only once the line is written again
      const unit = key?.sequence ? key.sequence.codePointAt(0) : 0;
      if (unit >= 0xd800 && unit <= 0xdfff) this[_refreshLine]();
    }]);
    listeners.push([input, 'end', () => atEnd(this.line)]);
    if (output != null) listeners.push([output, 'resize', () => this[_refreshLine]()]);
    this[_setRawMode](true);
  } else {
    this[_decoder] = new StringDecoder('utf8');
    listeners.push([input, 'data', (data) => this[_normalWrite](data)]);
    listeners.push([input, 'end', () => atEnd(this[_line_buffer])]);
  }
  for (const [input, event, listener] of listeners) input.on(event, listener);
  this.once('close', () => { for (const [stream, event, listener] of listeners) stream.removeListener(event, listener); });
  if (signal) {
    const onAborted = () => this.close();
    if (signal.aborted) process.nextTick(onAborted);
    else this.once('close', EventEmitter.addAbortListener(signal, onAborted)[Symbol.dispose]);
  }
  input.resume();
}
Object.setPrototypeOf(InterfaceConstructor.prototype, EventEmitter.prototype);
Object.setPrototypeOf(InterfaceConstructor, EventEmitter);

const historyAccessors = {
  history: { __proto__: null, configurable: true, enumerable: true, get() { return this.historyManager.history; }, set(v) { this.historyManager.history = v; } },
  historyIndex: { __proto__: null, configurable: true, enumerable: true, get() { return this.historyManager.index; }, set(v) { this.historyManager.index = v; } },
  historySize: { __proto__: null, configurable: true, enumerable: true, get() { return this.historyManager.size; } },
  isFlushing: { __proto__: null, configurable: true, enumerable: true, get() { return this.historyManager.isFlushing; } },
};

class Interface extends InterfaceConstructor {
  get columns() { return this.output?.columns || Infinity; }
  setPrompt(prompt) { this[_prompt] = prompt; }
  getPrompt() { return this[_prompt]; }
  setupHistoryManager(options) {
    this.historyManager = new History(this, options);
    if (options.onHistoryFileLoaded) this.historyManager.initialize(options.onHistoryFileLoaded);
    Object.defineProperties(this, historyAccessors);
  }

  prompt(preserveCursor) {
    if (this.paused) this.resume();
    if (!this.terminal || process.env.TERM === 'dumb') { this[_writeToOutput](this[_prompt]); return; }
    if (!preserveCursor) this.cursor = 0;
    this[_refreshLine]();
  }
  /** Shows `query` and passes the next line to `callback` instead of emitting it. */
  [_ask](query, callback) {
    if (this.closed) throw new ERR_USE_AFTER_CLOSE('readline');
    if (!this[_questionCallback]) {
      this[_oldPrompt] = this[_prompt];
      this.setPrompt(query);
      this[_questionCallback] = callback;
    }
    this.prompt();
  }
  [_cancelQuestion]() {
    if (!this[_questionCallback]) return;
    this[_questionCallback] = null;
    this.setPrompt(this[_oldPrompt]);
    this.clearLine();
  }
  [_onLine](line) {
    const callback = this[_questionCallback];
    if (!callback) { this.emit('line', line); return; }
    this[_questionCallback] = null;
    this.setPrompt(this[_oldPrompt]);
    callback(line);
  }

  close() {
    if (this.closed) return;
    this.pause();
    if (this.terminal) this[_setRawMode](false);
    this.closed = true;
    this.emit('close');
  }
  pause() {
    if (this.closed) throw new ERR_USE_AFTER_CLOSE('readline');
    if (this.paused) return;
    this.input.pause();
    this.paused = true;
    this.emit('pause');
    return this;
  }
  resume() {
    if (this.closed) throw new ERR_USE_AFTER_CLOSE('readline');
    if (!this.paused) return;
    this.input.resume();
    this.paused = false;
    this.emit('resume');
    return this;
  }
  write(data, key) {
    if (this.closed) throw new ERR_USE_AFTER_CLOSE('readline');
    if (this.paused) this.resume();
    if (this.terminal) this[_ttyWrite](data, key); else this[_normalWrite](data);
  }
  [_setRawMode](mode) {
    const was = this.input.isRaw;
    if (typeof this.input.setRawMode === 'function') this.input.setRawMode(mode);
    return was;
  }

  /** Input that is no terminal: split into lines. */
  [_normalWrite](data) {
    if (data === undefined) return;
    let string = this[_decoder].write(data);
    if (this[_sawReturnAt] && Date.now() - this[_sawReturnAt] <= this.crlfDelay) {
      if (string[0] === '\n') string = string.slice(1);
      this[_sawReturnAt] = 0;
    }
    if (!string) return;
    const lines = /[\r\u2028\u2029]/.test(string) ? string.split(lineEnding) : string.split('\n');
    lines[0] = (this[_line_buffer] || '') + lines[0];
    if (lines.length > 1) this[_sawReturnAt] = string.endsWith('\r') ? Date.now() : 0;
    this[_line_buffer] = lines.pop();
    for (const line of lines) this[_onLine](line);
  }

  // ---- display

  [_writeToOutput](text) {
    validateString(text, 'stringToWrite');
    if (this.output != null) this.output.write(text);
  }
  [_colored](text) { return this[_colorize]?.(text) ?? text; }
  /** Writes prompt and line again and puts the cursor where it belongs. */
  [_refreshLine]() {
    const end = this[_getDisplayPos](this[_prompt] + this.line), at = this.getCursorPos();
    if (this.prevRows > 0) moveCursor(this.output, 0, -this.prevRows);
    cursorTo(this.output, 0);
    clearScreenDown(this.output);
    if (this[_isMultiline]) {
      const [first, ...rest] = this.line.split('\n');
      this[_writeToOutput](this[_prompt] + this[_colored](first));
      for (const line of rest) this[_writeToOutput](`\n${kMultilinePrompt}${this[_colored](line)}`);
    } else this[_writeToOutput](this[_prompt] + this[_colored](this.line));
    if (end.cols === 0) this[_writeToOutput](' '); // makes the terminal start the new row
    cursorTo(this.output, at.cols);
    if (end.rows > at.rows) moveCursor(this.output, 0, at.rows - end.rows);
    this.prevRows = at.rows;
  }
  /** Row and column after the text, from where the prompt starts. */
  [_getDisplayPos](text) {
    const width = this.columns;
    let offset = 0, rows = 0;
    text = stripVTControlCharacters(text);
    if (/^[ -~]*$/.test(text)) { offset = text.length; text = ''; } // the usual case, at once
    for (const char of text) {
      if (char === '\n') {
        rows += Math.ceil(offset / width) || 1;
        offset = this[_isMultiline] ? kMultilinePrompt.length : 0;
      } else if (char === '\t') offset += this.tabSize - (offset % this.tabSize);
      else {
        const n = getStringWidth(char, false);
        if (n === 2 && (offset + 1) % width === 0) offset++; // does not fit into the last column
        offset += n;
      }
    }
    const cols = offset % width;
    return { cols, rows: rows + (offset - cols) / width };
  }
  [_moveCursor](dx) {
    if (dx === 0) return;
    const from = this.getCursorPos();
    this.cursor = Math.min(Math.max(this.cursor + dx, 0), this.line.length);
    const to = this.getCursorPos();
    if (from.rows === to.rows) moveCursor(this.output, to.cols - from.cols, 0); else this[_refreshLine]();
  }

  // ---- editing

  [_setLine](line = '') { this.line = line; this[_isMultiline] = line.includes('\n'); }
  /** Replaces the characters [from, to) and puts the cursor after the new text. */
  [_splice](from, to, text = '') {
    this[_beforeEdit](this.line, this.cursor);
    this[_setLine](this.line.slice(0, from) + text + this.line.slice(to));
    this.cursor = from + text.length;
  }
  [_beforeEdit](text, cursor) {
    if (this[_undoStack].push({ text, cursor }) > kMaxUndo) this[_undoStack].shift();
  }
  [_travel](from, to) {
    if (from.length === 0) return;
    to.push({ text: this.line, cursor: this.cursor });
    const { text, cursor } = from.pop();
    this[_setLine](text);
    this.cursor = cursor;
    this[_refreshLine]();
  }
  [_insertString](text) {
    const atEnd = this.cursor >= this.line.length, before = atEnd ? this.getCursorPos().rows : 0;
    if (atEnd) {
      this[_beforeEdit](this.line, this.cursor);
      this.line += text;
      this.cursor += text.length;
    } else this[_splice](this.cursor, this.cursor, text);
    // while pasted text comes in, only the new characters are written
    const plain = this[_colorize] === undefined && (!this.isCompletionEnabled || (atEnd && this.getCursorPos().rows <= before));
    if (plain) this[_writeToOutput](text); else this[_refreshLine]();
  }
  /** Length of the word before the cursor with the space after it. */
  [_wordBefore]() {
    const { line } = this;
    let i = line.slice(0, this.cursor).trimEnd().length;
    const kind = (c) => (/\s/.test(c) ? 0 : /\w/.test(c) ? 1 : 2);
    for (const wanted = i > 0 ? kind(line[i - 1]) : 0; i > 0 && kind(line[i - 1]) === wanted; i--);
    return this.cursor - i;
  }
  [_wordLeft]() { if (this.cursor > 0) this[_moveCursor](-this[_wordBefore]()); }
  [_wordRight]() { if (this.cursor < this.line.length) this[_moveCursor](/^(?:\s+|[^\w\s]+|\w+)\s*/.exec(this.line.slice(this.cursor))[0].length); }
  [_erase](from, to) { if (from < to) { this[_splice](from, to); this[_refreshLine](); } }
  [_deleteLeft]() { this[_erase](this.cursor - charLengthLeft(this.line, this.cursor), this.cursor); }
  [_deleteRight]() { if (this.cursor < this.line.length) this[_erase](this.cursor, this.cursor + charLengthAt(this.line, this.cursor)); }
  [_deleteWordLeft]() { this[_erase](this.cursor - this[_wordBefore](), this.cursor); }
  [_deleteWordRight]() {
    if (this.cursor < this.line.length) this[_erase](this.cursor, this.cursor + /^(?:\s+|\W+|\w+)\s*/.exec(this.line.slice(this.cursor))[0].length);
  }
  [_kill](from, to) {
    const text = this.line.slice(from, to);
    this[_splice](from, to);
    if (text && text !== this[_killRing][0]) {
      this[_killRing].unshift(text);
      if (this[_killRing].length > kMaxKilled) this[_killRing].pop();
      this[_killRingCursor] = 0;
    }
    this[_refreshLine]();
  }
  [_deleteLineLeft]() { this[_kill](0, this.cursor); }
  [_deleteLineRight]() { this[_kill](this.cursor, this.line.length); }
  [_yank]() {
    if (this[_killRing].length === 0) return;
    this[_yanking] = true;
    this[_insertString](this[_killRing][this[_killRingCursor]]);
  }
  /** Replaces the text just yanked by the one deleted before it. */
  [_yankPop]() {
    if (!this[_yanking] || this[_killRing].length < 2) return;
    const last = this[_killRing][this[_killRingCursor]];
    this[_killRingCursor] = (this[_killRingCursor] + 1) % this[_killRing].length;
    const text = this[_killRing][this[_killRingCursor]], start = this.cursor - last.length;
    this[_setLine](this.line.slice(0, start) + text + this.line.slice(this.cursor));
    this.cursor = start + text.length;
    this[_refreshLine]();
  }

  // ---- lines and history

  clearLine() {
    this[_moveCursor](Infinity);
    this[_writeToOutput]('\r\n');
    this[_setLine]('');
    this.cursor = 0;
    this.prevRows = 0;
  }
  getCursorPos() { return this[_getDisplayPos](this[_prompt] + this.line.slice(0, this.cursor)); }
  [_addHistory]() { return this.historyManager.add(this[_isMultiline], this[_lastCommandErrored]); }
  [_line]() {
    this[_entered] = { line: this.line, cursor: this.cursor, prevRows: this.prevRows };
    const line = this[_addHistory]();
    this[_undoStack] = [];
    this[_redoStack] = [];
    this.clearLine();
    this[_onLine](line);
  }
  /** Takes back the last enter, which did not complete a command, and adds a line break instead. */
  [_continueLine]() {
    const { line, cursor, prevRows } = this[_entered];
    const before = line.slice(0, cursor), after = line.slice(cursor);
    this[_setLine](`${before}\n${after}`);
    this.cursor = cursor + 1;
    if (after.length === 0) {
      this[_writeToOutput](kMultilinePrompt);
      this.prevRows = this.line.split('\n').length - 1;
      return;
    }
    // the terminal's cursor is below everything: write again from the line that was split
    const above = before.split('\n');
    let text = after;
    if (prevRows > 0) {
      moveCursor(this.output, (above[above.length - 2] || '').length + kMultilinePrompt.length, -(after.split('\n').length + 1));
      text = `${above[above.length - 1]}\n${after}`;
    } else moveCursor(this.output, 0, -line.split('\n').length);
    clearScreenDown(this.output);
    if (prevRows > 0) this[_writeToOutput]('\n');
    this[_writeToOutput](above.length < 2 ? `${this[_prompt]}${before}\n${kMultilinePrompt}` : kMultilinePrompt);
    this[_writeToOutput](text.replaceAll('\n', `\n${kMultilinePrompt}`));
    const at = this.getCursorPos(), end = this[_getDisplayPos](this.line);
    moveCursor(this.output, at.cols - end.cols, at.rows - end.rows);
    this.prevRows = at.rows;
  }
  [_browse](step) {
    if (!this.historyManager.canGo(step)) return;
    this[_beforeEdit](this.line, this.cursor);
    this[_setLine](this.historyManager.go(step, this[_search]));
    this.cursor = this.line.length;
    this[_refreshLine]();
  }
  [_historyNext]() { this[_browse](-1); }
  [_historyPrev]() { this[_browse](1); }
  /** Up (-1) or down (1): within an entry of several lines, else through the history. */
  [_vertical](step) {
    if (this[_isMultiline]) {
      const { rows, cols } = this.getCursorPos(), lines = this.line.split('\n'), next = lines[rows + step];
      if (next !== undefined && (step > 0 || rows > 0)) { this[_moveCursor](this[_toRow](step, lines[rows], next, cols)); return; }
    }
    this[_wantedColumn] = -1;
    if (step < 0) this[_historyPrev](); else this[_historyNext]();
  }
  [_toRow](step, line, next, cols) {
    const toEnd = step > 0 ? line.length - cols + kMultilinePrompt.length + next.length + 1 : 1 - cols;
    if (cols > next.length + 1) {
      if (this[_wantedColumn] === -1) this[_wantedColumn] = cols;
      return toEnd;
    }
    let distance = step > 0 ? line.length + 1 : -next.length - 1;
    if (this[_wantedColumn] !== -1) {
      if (this[_wantedColumn] > next.length) return toEnd;
      distance += this[_wantedColumn] - cols;
      this[_wantedColumn] = -1;
    }
    return distance;
  }

  // ---- completion

  [_tabComplete](again) {
    this.pause();
    this.completer(this.line.slice(0, this.cursor), (err, result) => {
      this.resume();
      if (err) this[_completionFailed](err); else this[_completed](again, result);
    });
  }
  [_completionFailed](err) { this[_writeToOutput](`Tab completion error: ${inspect(err)}`); }
  [_completed](again, { 0: completions, 1: completeOn }) {
    if (!completions || completions.length === 0) return;
    const prefix = commonPrefix(completions.filter((e) => e !== ''));
    if (prefix.startsWith(completeOn) && prefix.length > completeOn.length) { this[_insertString](prefix.slice(completeOn.length)); return; }
    if (!completeOn.startsWith(prefix)) {
      const start = this.cursor - completeOn.length;
      this[_setLine](this.line.slice(0, start) + prefix + this.line.slice(this.cursor));
      this.cursor = start + prefix.length;
      this[_refreshLine]();
      return;
    }
    if (!again) return;
    this[_beforeEdit](this.line, this.cursor);
    // a table; empty entries separate groups
    const widths = completions.map((e) => getStringWidth(e)), width = Math.max(...widths) + 2;
    let perRow = Math.floor(this.columns / width) || 1;
    if (perRow === Infinity) perRow = 1;
    let out = '\r\n', column = 0, gap = 0;
    completions.forEach((text, i) => {
      if (text === '' || column === perRow) { out += '\r\n'; column = 0; gap = 0; } else out += ' '.repeat(gap);
      if (text === '') { out += '\r\n'; return; }
      out += text;
      gap = width - widths[i];
      column++;
    });
    if (column !== 0) out += '\r\n\r\n';
    this[_writeToOutput](out);
    this[_refreshLine]();
  }

  // ---- keys

  [_interrupt](event, name) {
    if (event && this.listenerCount(event) > 0) { this.emit(event); return; }
    this.close();
    this[_questionReject]?.(new AbortError(`Aborted with ${name}`));
  }
  [_suspend]() {
    if (this.listenerCount('SIGTSTP') > 0) { this.emit('SIGTSTP'); return; }
    process.once('SIGCONT', () => {
      if (!this.paused) { this.pause(); this.emit('SIGCONT'); }
      this[_setRawMode](true);
      this[_refreshLine]();
    });
    this[_setRawMode](false);
    process.kill(process.pid, 'SIGTSTP');
  }
  /** Handles one key press of the terminal, or text written to it. */
  [_ttyWrite](s, key) {
    key ||= {};
    const previous = this[_previousKey], plain = !key.ctrl && !key.meta, vertical = key.name === 'up' || key.name === 'down';
    this[_previousKey] = key;
    if (!key.meta || key.name !== 'y') this[_yanking] = false;
    if (vertical && plain && !key.shift) {
      if (this[_search] === null && !this[_isMultiline]) this[_search] = this.line.slice(0, this.cursor);
    } else if (this[_search] !== null) {
      this[_search] = null;
      if (this.history.length === this.historyIndex) this.historyIndex = -1;
    }
    const code = typeof key.sequence === 'string' ? key.sequence.codePointAt(0) : undefined;
    if (code === 0x1f) { this[_travel](this[_undoStack], this[_redoStack]); return; }
    if (code === 0x1e) { this[_travel](this[_redoStack], this[_undoStack]); return; }
    if (key.name === 'escape') return;
    if (plain) this[_plainKey](s, key, previous);
    else {
      const command = (key.ctrl ? (key.shift ? kCtrlShiftKeys : kCtrlKeys) : kMetaKeys)[key.name];
      if (command !== undefined) Reflect.apply(command, this, []);
    }
    if (!(vertical && plain)) this[_wantedColumn] = -1;
  }
  [_plainKey](s, key, previous) {
    // \r and \n shortly after each other are one line ending
    if (this[_sawReturnAt] && key.name !== 'enter') this[_sawReturnAt] = 0;
    switch (key.name) {
      case 'return': this[_sawReturnAt] = Date.now(); this[_line](); return;
      case 'enter':
        if (this[_sawReturnAt] === 0 || Date.now() - this[_sawReturnAt] > this.crlfDelay) this[_line]();
        this[_sawReturnAt] = 0;
        return;
      case 'backspace': this[_deleteLeft](); return;
      case 'delete': this[_deleteRight](); return;
      case 'left': this[_moveCursor](-charLengthLeft(this.line, this.cursor)); return;
      case 'right': this[_moveCursor](charLengthAt(this.line, this.cursor)); return;
      case 'home': this[_moveCursor](-Infinity); return;
      case 'end': this[_moveCursor](Infinity); return;
      case 'up': this[_vertical](-1); return;
      case 'down': this[_vertical](1); return;
      case 'tab':
        if (typeof this.completer === 'function' && this.isCompletionEnabled) { this[_tabComplete](previous?.name === 'tab'); return; }
    }
    if (typeof s !== 'string' || !s) return;
    const lines = s.split(lineEnding);
    for (let i = 0; i < lines.length - 1; i++) { this[_insertString](lines[i]); this[_line](); }
    this[_insertString](lines[lines.length - 1]);
  }

  /** The lines as an async iterator; leaving the loop does not close the interface. */
  [Symbol.asyncIterator]() {
    return this[_lines] ??= EventEmitter.on(this, 'line', { close: ['close'], highWaterMark: 1024, [Symbol.for('nodejs.firstEventParam')]: true });
  }
}
Interface.prototype[Symbol.dispose] = { [Symbol.dispose]() { this.close(); } }[Symbol.dispose];

const kCtrlShiftKeys = { __proto__: null, backspace() { this[_deleteLineLeft](); }, delete() { this[_deleteLineRight](); } };
const kCtrlKeys = {
  __proto__: null,
  c() { this[_interrupt]('SIGINT', 'Ctrl+C'); },
  d() { if (this.cursor === 0 && this.line.length === 0) this[_interrupt]('', 'Ctrl+D'); else this[_deleteRight](); },
  h() { this[_deleteLeft](); },
  u() { this[_deleteLineLeft](); },
  k() { this[_deleteLineRight](); },
  a() { this[_moveCursor](-Infinity); },
  e() { this[_moveCursor](Infinity); },
  b() { this[_moveCursor](-charLengthLeft(this.line, this.cursor)); },
  f() { this[_moveCursor](charLengthAt(this.line, this.cursor)); },
  l() { cursorTo(this.output, 0, 0); clearScreenDown(this.output); this[_refreshLine](); },
  n() { this[_historyNext](); },
  p() { this[_historyPrev](); },
  y() { this[_yank](); },
  z() { this[_suspend](); },
  w() { this[_deleteWordLeft](); },
  backspace() { this[_deleteWordLeft](); },
  delete() { this[_deleteWordRight](); },
  left() { this[_wordLeft](); },
  right() { this[_wordRight](); },
};
const kMetaKeys = {
  __proto__: null,
  b() { this[_wordLeft](); },
  f() { this[_wordRight](); },
  d() { this[_deleteWordRight](); },
  delete() { this[_deleteWordRight](); },
  backspace() { this[_deleteWordLeft](); },
  y() { this[_yankPop](); },
};

module.exports = { Interface, InterfaceConstructor, kMultilinePrompt };
