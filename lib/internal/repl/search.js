'use strict';
// Ctrl+R and Ctrl+S at the prompt: finds earlier input while the text to find is being typed.
const { cursorTo, moveCursor, clearScreenDown } = require('internal/readline/keys');
const { _getDisplayPos, _search, _setLine } = require('internal/readline/keys').names;

const labels = { r: 'bck-i-search: ', s: 'fwd-i-search: ' };

/** Returns a function (string, key) that says whether the search has used the key. */
function reverseSearch(repl) {
  if (process.env.TERM === 'dumb') return () => false;
  const seen = new Set(); // entries already offered
  let active = false, direction = 'r', input = '';
  let index = -1, column = -1; // where to go on looking
  let match = null; // { index, column } of the entry shown
  let promptPos;

  const step = () => (direction === 'r' ? 1 : -1);
  const nextEntry = () => { seen.add(repl.history[index]); index += step(); column = -1; };
  const turn = (name) => {
    if (labels[name] === undefined) return false;
    if (direction !== name) { seen.clear(); direction = name; }
    return true;
  };

  function search() {
    const label = labels[direction];
    if (input === '') { show(repl.line, `${label}_`); return; }
    index = direction === 'r' ? Math.max(index, 0) : Math.min(index, repl.history.length - 1);
    while (index >= 0 && index < repl.history.length) {
      const entry = repl.history[index];
      if (seen.has(entry)) { index += step(); continue; }
      if (direction === 'r') column = entry.lastIndexOf(input, (column === -1 ? entry.length : column) - 1);
      else column = entry.indexOf(input, column + 1);
      if (column === -1) { nextEntry(); continue; }
      const end = column + input.length;
      show(repl.useColors ? `${entry.slice(0, column)}\x1b[4m${input}\x1b[24m${entry.slice(end)}` : entry, `${label}${input}_`, column);
      match = { index, column };
      if (direction === 'r' ? column === 0 : end === entry.length) nextEntry();
      return;
    }
    show(repl.line, `failed-${label}${input}_`);
  }

  /** Writes the found entry in place of the line, the search below it, and goes back to `column`. */
  function show(entry, below, at = repl.cursor) {
    const prompt = repl.getPrompt();
    let up = 0;
    if (match !== null) up = repl[_getDisplayPos](prompt + repl.history[match.index].slice(0, match.column)).rows;
    else if (active && repl.line !== '') up = repl.getCursorPos().rows;
    if (match !== null || (active && repl.line !== '')) cursorTo(repl.output, promptPos.cols);
    if (up !== 0) moveCursor(repl.output, 0, -up);
    if (active) {
      clearScreenDown(repl.output);
      repl.output.write(`${entry}\n${below}`);
    } else repl.output.write(`\n${below}`);
    match = null;
    const cursor = repl[_getDisplayPos](prompt + entry.slice(0, at)), end = repl[_getDisplayPos](prompt + entry), last = repl[_getDisplayPos](below);
    moveCursor(repl.output, 0, -1 - (last.rows - (last.cols === 0 ? 1 : 0)) - (end.rows - cursor.rows));
    cursorTo(repl.output, cursor.cols);
  }

  function restart(text) {
    input = text;
    column = -1;
    index = repl.historyIndex;
    seen.clear();
  }

  /** Ends the search; the entry shown becomes the line. */
  function finish() {
    active = false;
    if (match !== null) {
      repl[_setLine](repl.history[match.index]);
      repl.cursor = match.column;
      repl.historyIndex = match.index;
      match = null;
    }
    cursorTo(repl.output, promptPos.cols);
    moveCursor(repl.output, 0, promptPos.rows);
    clearScreenDown(repl.output);
    if (repl.line !== '') {
      repl.output.write(repl.line);
      if (repl.line.length !== repl.cursor) {
        const { cols, rows } = repl.getCursorPos();
        cursorTo(repl.output, cols);
        moveCursor(repl.output, 0, rows);
      }
    }
    restart('');
  }

  return function onKey(string, key) {
    if (!active) {
      if (!key.ctrl || !turn(key.name)) return false;
      index = repl.historyIndex;
      promptPos = repl[_getDisplayPos](repl.getPrompt());
      show(repl.line, `${labels[direction]}_`);
      active = true;
    } else if (key.ctrl && turn(key.name)) {
      search();
    } else if (key.name === 'backspace' || (key.ctrl && (key.name === 'h' || key.name === 'w'))) {
      restart(input.slice(0, -1));
      search();
    } else if ((key.ctrl && key.name === 'c') || key.name === 'escape') {
      match = null;
      finish();
      return true;
    } else if (key.ctrl || key.meta || key.name === 'return' || key.name === 'enter' || typeof string !== 'string' || string === '') {
      finish();
      repl[_search] = '';
    } else {
      restart(input + string);
      search();
    }
    return active;
  };
}

module.exports = { reverseSearch };
