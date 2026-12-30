'use strict';
// .env files.

const trim = (s) => s.replace(/^[ \t\n]+/, '').replace(/[ \t\n]+$/, '');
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
  const lineEnd = (at) => { const nl = src.indexOf('\n', at); return nl === -1 ? n : nl; };
  const skip = (at) => { while (at < n && (src[at] === ' ' || src[at] === '\t' || src[at] === '\n')) at++; return at; };
  let i = 0;
  while ((i = skip(i)) < n) {
    const nl = lineEnd(i), line = src.slice(i, nl), eq = line.indexOf('=');
    if (src[i] === '#' || eq === -1) { i = nl + 1; continue; }
    let key = trim(line.slice(0, eq));
    i += eq + 1;
    if (i >= n || src[i] === '\n') { found.set(key, ''); i++; continue; }
    if (key === '') continue;
    if (key.startsWith('export ')) key = trim(key.slice(7));
    i = skip(i);
    const q = src[i], end = lineEnd(i);
    let value = src.slice(i, end), next = end + 1;
    if (q === '"' || q === "'" || q === '`') {
      const close = src.indexOf(q, i + 1);
      if (close !== -1) {
        value = src.slice(i + 1, close);
        if (q === '"') value = value.replaceAll('\\n', '\n');
        next = lineEnd(close) + 1;
      }
    } else {
      const hash = value.indexOf('#');
      value = trim(hash === -1 ? value : value.slice(0, hash));
    }
    found.set(key, value);
    i = next;
  }
  // in the order of their bytes, and with no name that means something else
  const out = {}, names = [...found.keys()].sort(byCodePoints);
  for (const name of names) Object.defineProperty(out, name, { __proto__: null, value: found.get(name), writable: true, enumerable: true, configurable: true });
  return out;
}
module.exports = { parse };
