'use strict';
// .env files.

const { trimOf } = require('internal/util');
const trim = (s) => trimOf(s, ' \t\n');
/** Runs before there is a Buffer, whose compare() would say the same. */
function byCodePoints(a, b) {
  let i = 0;
  while (i < a.length && a.codePointAt(i) === b.codePointAt(i)) i++;
  return (a.codePointAt(i) ?? -1) - (b.codePointAt(i) ?? -1);
}

/** The variables a .env file sets. A value may begin on a later line than its name, as in Node. */
function parse(content) {
  const found = new Map();
  const src = trim(content.toWellFormed().replaceAll('\r', ''));
  const n = src.length;
  // Where `c` comes next, or the end. What was found is kept: a text without one would be searched to its end again for each line.
  const next = (c) => { let at = -1; return (from) => { if (at < from) { at = src.indexOf(c, from); if (at === -1) at = n; } return at; }; };
  const lineEnd = next('\n'), equals = next('='), closing = { __proto__: null, '"': next('"'), "'": next("'"), '`': next('`') };
  const skip = (at) => { for (; at < n; at++) { const c = src.charCodeAt(at); if (c !== 32 && c !== 10 && c !== 9) break; } return at; };
  let i = 0;
  // As in Node, spaces are passed over only behind lines without a name and values without quotes: elsewhere a `#` behind them starts a name, not a comment.
  while (i < n) {
    const nl = lineEnd(i), eq = equals(i);
    if (i === nl || src[i] === '#') { i = nl + 1; continue; }
    if (eq >= nl) { i = skip(nl + 1); continue; }
    let key = trim(src.slice(i, eq));
    i = eq + 1;
    if (i >= n || src[i] === '\n') { found.set(key, ''); i++; continue; }
    if (key === '') { i = skip(i); continue; }
    if (key.startsWith('export ')) key = trim(key.slice(7));
    i = skip(i);
    const q = src[i], end = lineEnd(i);
    let value = src.slice(i, end), after;
    if (closing[q] !== undefined) {
      const close = closing[q](i + 1);
      if (close < n) {
        value = src.slice(i + 1, close);
        if (q === '"') value = value.replaceAll('\\n', '\n');
        after = lineEnd(close) + 1;
      }
    } else {
      const hash = value.indexOf('#');
      value = trim(hash === -1 ? value : value.slice(0, hash));
    }
    after ??= skip(end + 1);
    found.set(key, value);
    i = after;
  }
  // in the order of their bytes, and with no name that means something else
  const out = {}, names = [...found.keys()].sort(byCodePoints);
  for (const name of names) Object.defineProperty(out, name, { __proto__: null, value: found.get(name), writable: true, enumerable: true, configurable: true });
  return out;
}
module.exports = { parse };
