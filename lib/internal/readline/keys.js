'use strict';
// Terminal control sequences in both directions: cursor movement out, key presses in.
const { StringDecoder } = require('string_decoder');
const { codes: { ERR_INVALID_ARG_VALUE, ERR_INVALID_CURSOR_POS } } = require('internal/errors');
const { validateFunction } = require('internal/validators');

// The inner names of the line editor: readline.Interface shows some of them as strings too.
const names = { __proto__: null };
for (const name of [
  '_addHistory', '_ask', '_beforeEdit', '_browse', '_cancelQuestion', '_colored', '_colorize', '_completed', '_completionFailed', '_continueLine', '_decoder',
  '_deleteLeft', '_deleteLineLeft', '_deleteLineRight', '_deleteRight', '_deleteWordLeft', '_deleteWordRight', '_entered', '_erase', '_getDisplayPos', '_historyNext',
  '_historyPrev', '_insertString', '_interrupt', '_isMultiline', '_kill', '_killRing', '_killRingCursor', '_lastCommandErrored', '_line', '_line_buffer', '_lines',
  '_moveCursor', '_normalWrite', '_oldPrompt', '_onLine', '_plainKey', '_previousKey', '_prompt', '_questionCallback', '_questionReject', '_redoStack', '_refreshLine',
  '_sawKeyPress', '_sawReturnAt', '_search', '_setLine', '_setRawMode', '_splice', '_suspend', '_tabComplete', '_toRow', '_travel', '_ttyWrite', '_undoStack',
  '_vertical', '_wantedColumn', '_wordBefore', '_wordLeft', '_wordRight', '_writeToOutput', '_yank', '_yankPop', '_yanking',
]) names[name] = Symbol(name);
const { _sawKeyPress } = names;

const ESC = '\x1b';
const kClear = { left: `${ESC}[1K`, right: `${ESC}[0K`, line: `${ESC}[2K`, down: `${ESC}[0J` };
const toColumn = (x, y) => (typeof y === 'number' ? `${ESC}[${y + 1};${x + 1}H` : `${ESC}[${x + 1}G`);
const toRelative = (dx, dy) => (dx < 0 ? `${ESC}[${-dx}D` : dx > 0 ? `${ESC}[${dx}C` : '') + (dy < 0 ? `${ESC}[${-dy}A` : dy > 0 ? `${ESC}[${dy}B` : '');
const toErase = (dir) => (dir < 0 ? kClear.left : dir > 0 ? kClear.right : kClear.line);

/** Writes `data`, or only calls back when there is nothing to write or nowhere to write it. */
function put(stream, data, callback) {
  if (stream != null && data !== '') return stream.write(data, callback);
  if (typeof callback === 'function') process.nextTick(callback, null);
  return true;
}
const checkCallback = (callback) => { if (callback !== undefined) validateFunction(callback, 'callback'); };

function cursorTo(stream, x, y, callback) {
  checkCallback(callback);
  if (typeof y === 'function') { callback = y; y = undefined; }
  if (Number.isNaN(x)) throw new ERR_INVALID_ARG_VALUE('x', x);
  if (Number.isNaN(y)) throw new ERR_INVALID_ARG_VALUE('y', y);
  if (stream == null || (typeof x !== 'number' && typeof y !== 'number')) return put(null, '', callback);
  if (typeof x !== 'number') throw new ERR_INVALID_CURSOR_POS();
  return put(stream, toColumn(x, y), callback);
}
function moveCursor(stream, dx, dy, callback) { checkCallback(callback); return put(stream, toRelative(dx, dy), callback); }
function clearLine(stream, dir, callback) { checkCallback(callback); return put(stream, toErase(dir), callback); }
function clearScreenDown(stream, callback) { checkCallback(callback); return put(stream, kClear.down, callback); }

// ---- characters

/** UTF-16 units of the character before / at `i`. */
function charLengthLeft(str, i) {
  if (i <= 0) return 0;
  return (i > 1 && str.codePointAt(i - 2) > 0xffff) || str.codePointAt(i - 1) > 0xffff ? 2 : 1;
}
const charLengthAt = (str, i) => (str.codePointAt(i) > 0xffff ? 2 : 1);

function commonPrefix(strings) {
  if (strings.length === 0) return '';
  const sorted = strings.toSorted(), first = sorted[0], last = sorted[sorted.length - 1];
  let n = 0;
  while (n < first.length && first[n] === last[n]) n++;
  return first.slice(0, n);
}

// ---- keys

// Escape codes by key: xterm, gnome, rxvt, putty, Cygwin and the Linux console.
const kKeys = new Map(Object.entries({
  'f1': '[P OP [11~ [[A', 'f2': '[Q OQ [12~ [[B', 'f3': '[R OR [13~ [[C', 'f4': '[S OS [14~ [[D', 'f5': '[15~ [[E', 'f6': '[17~', 'f7': '[18~', 'f8': '[19~',
  'f9': '[20~', 'f10': '[21~', 'f11': '[23~', 'f12': '[24~', 'paste-start': '[200~', 'paste-end': '[201~',
  'up': '[A OA [a Oa', 'down': '[B OB [b Ob', 'right': '[C OC [c Oc', 'left': '[D OD [d Od', 'clear': '[E OE [e Oe',
  'home': '[H OH [1~ [7~ [7$ [7^', 'end': '[F OF [4~ [8~ [8$ [8^', 'insert': '[2~ [2$ [2^', 'delete': '[3~ [3$ [3^',
  'pageup': '[5~ [[5~ [5$ [5^', 'pagedown': '[6~ [[6~ [6$ [6^', 'tab': '[Z',
}).flatMap(([name, list]) => list.split(' ').map((code) => [code, name])));
const kPlain = { '__proto__': null, '\r': 'return', '\n': 'enter', '\t': 'tab', '\b': 'backspace', '\x7f': 'backspace', [ESC]: 'escape', ' ': 'space' };
const isDigit = (c) => c >= '0' && c <= '9';

/**
 * Turns characters into 'keypress' events on `stream`. An empty string given to next() ends a
 * sequence that began with an escape but got no further characters in time.
 */
function* emitKeys(stream) {
  for (;;) {
    let ch = yield, s = ch, escaped = false;
    const key = { sequence: null, name: undefined, ctrl: false, meta: false, shift: false };
    if (ch === ESC) {
      escaped = true;
      s += (ch = yield);
      if (ch === ESC) s += (ch = yield);
    }
    if (escaped && (ch === 'O' || ch === '[')) {
      // ESC O [modifier] letter, or ESC [ [number][;modifier] letter-or-~^$
      let code = ch, modifier = 0;
      if (ch === 'O') {
        s += (ch = yield);
        if (isDigit(ch)) { modifier = ch - 1; s += (ch = yield); }
        code += ch;
      } else {
        s += (ch = yield);
        if (ch === '[') { code += ch; s += (ch = yield); }
        const start = s.length - 1;
        for (let i = 0; i < 3 && isDigit(ch); i++) s += (ch = yield);
        if (ch === ';') { s += (ch = yield); if (isDigit(ch)) s += yield; }
        const rest = s.slice(start);
        let m;
        if ((m = /^(\d\d?)(?:;(\d))?([~^$])$/.exec(rest)) !== null) { code += m[1] + m[3]; modifier = (m[2] || 1) - 1; }
        else if ((m = /^(?:(?:\d;)?(\d))?([A-Za-z])$/.exec(rest)) !== null) { code += m[2]; modifier = (m[1] || 1) - 1; }
        else code += rest;
      }
      // the modifier is one more than the sum of shift 1, left alt 2, ctrl 4 and right alt 8
      key.name = kKeys.get(code) ?? 'undefined';
      key.ctrl = !!(modifier & 4) || (kKeys.has(code) && /^(?:O[a-e]|\[\d\^)$/.test(code));
      key.meta = !!(modifier & 10);
      key.shift = !!(modifier & 1) || (kKeys.has(code) && /^\[(?:[a-e]|\d\$|Z)$/.test(code));
      key.code = code;
    } else if (kPlain[ch] !== undefined) {
      key.name = kPlain[ch];
      key.meta = escaped;
    } else if (!escaped && ch <= '\x1a') {
      key.name = String.fromCharCode(ch.charCodeAt(0) + 96);
      key.ctrl = true;
    } else if (/^[0-9A-Za-z]$/.test(ch)) {
      key.name = ch.toLowerCase();
      key.shift = ch >= 'A' && ch <= 'Z';
      key.meta = escaped;
    } else if (escaped) {
      key.name = ch.length > 0 ? undefined : 'escape';
      key.meta = true;
    }
    key.sequence = s;
    if (s.length !== 0 && (key.name !== undefined || escaped)) stream.emit('keypress', escaped ? undefined : s, key);
    else if (charLengthAt(s, 0) === s.length) stream.emit('keypress', s, key);
  }
}

const kDecoders = Symbol('keypress-decoder');
/** Makes `stream` emit 'keypress' events while something listens for them. */
function emitKeypressEvents(stream, iface = {}) {
  if (stream[kDecoders]) return;
  const restart = () => { const keys = emitKeys(stream); keys.next(); return keys; };
  const text = stream[kDecoders] = new StringDecoder('utf8');
  let keys = restart(), timer;
  const { escapeCodeTimeout = 500 } = iface;
  function onData(input) {
    if (stream.listenerCount('keypress') === 0) {
      stream.removeListener('data', onData);
      stream.on('newListener', onNewListener);
      return;
    }
    const string = text.write(input);
    if (!string) return;
    clearTimeout(timer);
    // several characters at once were pasted: no completion, except after the last
    iface[_sawKeyPress] = charLengthAt(string, 0) === string.length;
    iface.isCompletionEnabled = false;
    let length = 0;
    for (const character of string) {
      length += character.length;
      const last = length === string.length;
      if (last) iface.isCompletionEnabled = true;
      try {
        keys.next(character);
        if (last && character === ESC) timer = setTimeout(() => keys.next(''), escapeCodeTimeout);
      } catch (err) {
        keys = restart();
        throw err;
      }
    }
  }
  function onNewListener(event) {
    if (event !== 'keypress') return;
    stream.on('data', onData);
    stream.removeListener('newListener', onNewListener);
  }
  if (stream.listenerCount('keypress') > 0) stream.on('data', onData); else stream.on('newListener', onNewListener);
}

module.exports = { names, kClear, toColumn, toRelative, toErase, cursorTo, moveCursor, clearLine, clearScreenDown, charLengthLeft, charLengthAt, commonPrefix, emitKeypressEvents };
