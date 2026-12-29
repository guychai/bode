'use strict';
// While something is typed at the prompt: the rest of the only name it can become, in grey behind it, and what
// the input would evaluate to, in the line below. Code that would change anything is not run to its end.
const { inspect, getStringWidth } = require('internal/inspect');
const { cursorTo, moveCursor, clearLine, clearScreenDown, commonPrefix } = require('internal/readline/keys');
const { getOption } = require('internal/options');
const { isValidSyntax } = require('internal/repl/evaluate');
const { _getDisplayPos, _insertString } = require('internal/readline/keys').names;

const TIME_LIMIT = 333, MAX_WIDTH = 250;
const plain = { colors: false, depth: 1, showHidden: false };

/** The text for what `code` evaluates to, or undefined if that is better not shown. */
function evaluate(repl, code, hasNames) {
  const { attempt, compile, runPure } = require('internal/inspector/runtime');
  let result;
  try {
    result = attempt(() => runPure(compile(code, 'REPL'), repl.useGlobal ? undefined : require('internal/vm').realmOf(repl.context), undefined, TIME_LIMIT));
  } catch { return undefined; } // it takes too long
  const { value, thrown } = result;
  if (thrown && value !== null && typeof value === 'object') {
    const kind = Object.getPrototypeOf(value)?.constructor?.name, isStrict = getOption('--use-strict') || repl.replMode === require('repl').REPL_MODE_STRICT;
    if (kind === 'EvalError' || kind === 'SyntaxError' || (kind === 'ReferenceError' && (hasNames || !isStrict))) return undefined;
  }
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return inspect(value, plain);
  // Node shows objects by the `util` of the context, and nothing once the program has put something else there
  if (Object.getOwnPropertyDescriptor(repl.context, 'util')?.get === undefined) return undefined;
  try { return inspect(value, { ...repl.writer.options, colors: false, depth: 1, compact: true, breakLength: Infinity }); } catch { return undefined; }
}

class Preview {
  #repl;
  #value = false; // whether a value is shown
  #rest = null; // the end of the name that is shown
  #refused; // the line whose completion Escape has dismissed
  #asked = 0; #hasNames = false;

  constructor(repl) { this.#repl = repl; }

  /** Where the input ends, and where the cursor is. */
  #places() {
    const repl = this.#repl, end = repl[_getDisplayPos](`${repl.getPrompt()}${repl.line}`);
    return { end, cursor: repl.cursor === repl.line.length ? end : repl.getCursorPos() };
  }
  #isAtEnd() { const { end, cursor } = this.#places(); return end.rows === cursor.rows && end.cols === cursor.cols; }

  /** The lines are drawn anew. */
  forget() { this.#value = false; }

  /** Takes away what is shown, before `key` is handled. Return takes the completion over. */
  clear(key) {
    const repl = this.#repl, { output } = repl;
    if (this.#value) {
      const { end, cursor } = this.#places(), down = end.rows - cursor.rows + 1;
      moveCursor(output, 0, down);
      clearLine(output);
      moveCursor(output, 0, -down);
      this.#value = false;
    }
    if (this.#rest !== null) {
      const { end, cursor } = this.#places(), moves = repl.cursor !== repl.line.length, down = end.rows - cursor.rows;
      if (moves) { cursorTo(output, end.cols); moveCursor(output, 0, down); }
      if (repl[_getDisplayPos](`${repl.getPrompt()}${repl.line}${this.#rest}`).rows === end.rows) clearLine(output, 1); else clearScreenDown(output);
      if (moves) { cursorTo(output, cursor.cols); moveCursor(output, 0, -down); }
      if (!key.ctrl && !key.shift) {
        if (key.name === 'escape') { if (key.meta) this.#refused ??= repl.line; } else if ((key.name === 'return' || key.name === 'enter') && !key.meta && this.#refused !== repl.line && this.#isAtEnd()) repl[_insertString](this.#rest);
      }
      this.#rest = null;
    }
    if (this.#refused !== repl.line) this.#refused = undefined;
  }

  #complete() {
    const repl = this.#repl, { line, output } = repl, asked = ++this.#asked;
    repl.completer(line, (err, result) => {
      if (err || asked !== this.#asked || !result[0]?.length) return; // or it is out of date
      this.#hasNames = true;
      const shared = commonPrefix(result[0].filter(Boolean)), typed = result[1].length;
      if (shared.length <= typed) return;
      const rest = this.#rest = shared.slice(typed), { end, cursor } = this.#places();
      if (repl.cursor !== repl.line.length) { cursorTo(output, end.cols); moveCursor(output, 0, end.rows - cursor.rows); }
      output.write(repl.useColors ? `\x1b[90m${rest}\x1b[39m` : ` // ${rest}`);
      cursorTo(output, cursor.cols);
      const now = repl[_getDisplayPos](`${repl.getPrompt()}${repl.line}${rest}`);
      moveCursor(output, 0, cursor.rows - now.rows + (now.cols === 0 ? 1 : 0));
    });
  }

  /** Shows what there is to say about the line. */
  show(completes = true) {
    const repl = this.#repl, { output } = repl, line = repl.line.trim();
    if (this.#value || !repl.isCompletionEnabled || line === '') return;
    this.#hasNames = false;
    if (completes && !/[\r\n]/.test(repl.line)) this.#complete(); // as in Node, not in input of several lines
    if (repl._buffered) return;
    const code = this.#rest !== null && this.#isAtEnd() && this.#refused !== repl.line ? line + this.#rest : line;
    // braces are an object where that is possible, as when the line is run
    const isObject = code[0] === '{' && code.at(-1) !== ';' && isValidSyntax(code);
    let text = (isObject ? evaluate(repl, `(${code})`, this.#hasNames) : undefined) ?? evaluate(repl, code, this.#hasNames);
    if (text === undefined || text === line || (text === 'undefined' && (!repl.useColors || repl.ignoreUndefined))) return;
    this.#value = true;
    let width = Math.min(repl.columns, MAX_WIDTH);
    if (getStringWidth(text) > width) {
      width -= repl.useColors ? 4 : 7;
      let short = '';
      for (const char of text) { width -= getStringWidth(char); if (width < 0) break; short += char; }
      text = `${short}...`;
    }
    text = /^[^\r\n\v]*/.exec(text)[0];
    const { end, cursor } = this.#places(), down = end.rows - cursor.rows;
    moveCursor(output, 0, down);
    output.write(repl.useColors ? `\n\x1b[90m${text}\x1b[39m` : `\n// ${text}`);
    cursorTo(output, cursor.cols);
    moveCursor(output, 0, -down - 1);
  }
}

module.exports = { Preview };
