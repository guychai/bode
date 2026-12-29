'use strict';
// The lines entered so far, newest first, and the file that keeps them between sessions.
// An entry of several lines is one string with its lines reversed and joined by \r, so the file
// (one entry a line, newest first) reads the same way from top to bottom.
const { validateArray, validateNumber } = require('internal/validators');
const { _refreshLine, _writeToOutput } = require('internal/readline/keys').names;

const kFlushDelay = 15; // pasted lines are written together
const reverseLines = (text, from, to) => text.split(from).reverse().join(to);

class History {
  #rl; #path; #file = null; #timer = null; #writing = false; #dirty = false; #unique;
  constructor(rl, options) {
    if (options.history !== undefined) validateArray(options.history, 'history');
    if (options.size !== undefined) validateNumber(options.size, 'size', 0);
    this.#rl = rl;
    this.#path = typeof options.filePath === 'string' ? options.filePath.trim() : options.filePath;
    this.#unique = options.removeHistoryDuplicates || false;
    this.size = options.size ?? rl.historySize ?? 30;
    this.history = options.history ?? [];
    this.index = -1;
    this.isFlushing = false;
  }

  /** Records the current line; returns it, last line last. */
  add(isMultiline, lastCommandErrored) {
    const { line } = this.#rl;
    if (line.length === 0 || this.size === 0 || line.trim() === '') return line;
    // the first lines of an entry still being typed, or a broken command being corrected
    if ((isMultiline && this.index === -1) || lastCommandErrored) this.history.shift();
    const entry = reverseLines(line, '\n', '\r');
    if (this.history[0] !== entry) {
      if (this.#unique) {
        const i = this.history.indexOf(entry);
        if (i !== -1) this.history.splice(i, 1);
      }
      this.history.unshift(entry);
      if (this.history.length > this.size) this.history.pop();
    }
    this.index = -1;
    // listeners may edit the list, for example to drop a password
    const result = isMultiline ? reverseLines(this.history[0], '\r', '\r') : this.history[0];
    this.#rl.emit('history', this.history);
    return result;
  }

  canGo(step) { return this.history.length > 0 && (step < 0 ? this.index > -1 : this.index !== this.history.length); }
  /** The next older (1) or newer (-1) entry that starts with `search` and differs from the line. */
  go(step, search) {
    search ||= '';
    let i = this.index + step;
    while (i >= 0 && i < this.history.length && (!this.history[i].startsWith(search) || this.#rl.line === this.history[i])) i += step;
    this.index = i;
    return i === -1 || i === this.history.length ? search : reverseLines(this.history[i], '\r', '\n');
  }

  // ---- the file

  initialize(ready) {
    if (this.#path === '') { this.#explainOnUse(); ready(null, this.#rl); return; }
    if (!this.#path) {
      try { this.#path = require('path').join(require('os').homedir(), '.node_repl_history'); } catch {
        this.#say('\nError: Could not get the home directory.\nREPL session history will not be persisted.\n');
        this.#explainOnUse();
        ready(null, this.#rl);
        return;
      }
    }
    this.#rl.pause();
    // `ready` has to be called even when an output that throws stops the first attempt
    this.#load(ready).catch(() => this.#goWithout(ready));
  }
  #say(text) { this.#rl[_writeToOutput](text); this.#rl[_refreshLine](); }
  /** Without a file, the first look into an empty history tells how to get one. */
  #explainOnUse() {
    const rl = this.#rl, original = rl._historyPrev;
    rl._historyPrev = () => {
      if (this.history.length === 0) {
        this.#say('\nPersistent history support disabled. Set the NODE_REPL_HISTORY environment\nvariable to a valid, user-writable path to enable.\n');
      }
      rl._historyPrev = original;
      return rl._historyPrev();
    };
  }
  async #load(ready) {
    const rl = this.#rl;
    const { open, readFile } = require('fs').promises;
    try {
      // created if missing, readable by its owner only
      await (await open(this.#path, 'a+', 0o600)).close();
      const text = await readFile(this.#path, 'utf8');
      // lines may already have been entered meanwhile
      if (text) this.history.push(...text.split(/\r?\n+/, this.size));
      if (this.history.length > this.size) this.history.length = this.size;
      this.#file = await open(this.#path, 'r+');
      await this.#file.truncate(0);
      rl.on('line', () => this.#schedule());
      rl.once('exit', () => this.#whenFlushed(() => this.close()));
      rl.once('flushHistory', () => {
        if (rl.closed) return;
        rl.resume();
        ready(null, rl);
      });
      await this.#flush();
    } catch {
      await this.close();
      this.#goWithout(ready);
    }
  }
  #goWithout(ready) {
    this.#say('\nError: Could not open history file.\nREPL session history will not be persisted.\n');
    this.#explainOnUse();
    this.#rl.resume();
    ready(null, this.#rl);
  }
  get isOpen() { return this.#file !== null; }
  #whenFlushed(action) { if (this.isFlushing) this.#rl.once('flushHistory', () => this.#whenFlushed(action)); else action(); }
  #schedule() {
    this.isFlushing = true;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#flush(), kFlushDelay);
  }
  async #flush() {
    this.#timer = null;
    if (this.#writing) { this.#dirty = true; return; }
    this.#writing = true;
    try { await this.#file.write(this.history.join('\n'), 0, 'utf8'); } catch { this.#writing = false; return; }
    this.#writing = false;
    if (this.#dirty) { this.#dirty = false; this.#schedule(); return; }
    this.isFlushing = this.#timer !== null;
    if (!this.isFlushing) this.#rl.emit('flushHistory');
  }
  async close() {
    const file = this.#file;
    this.#file = null;
    try { await file?.close(); } catch { /* nothing is lost */ }
  }
}
module.exports = { History, reverseLines };
