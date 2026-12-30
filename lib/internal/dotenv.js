'use strict';
// .env files.

const trim = (s) => s.replace(/^[ \t\n]+|[ \t\n]+$/g, '');

/** Runs before there is a Buffer, whose compare() would say the same. */
function byCodePoints(a, b) {
  let i = 0;
  while (i < a.length && a.codePointAt(i) === b.codePointAt(i)) i++;
  return (a.codePointAt(i) ?? -1) - (b.codePointAt(i) ?? -1);
}

/** The variables a .env file sets, sorted by their names. */
function parse(content) {
  const found = new Map();
  const src = content.replaceAll('\r', '');
  let i = 0;
  while (i < src.length) {
    let nl = src.indexOf('\n', i);
    if (nl === -1) nl = src.length;
    const line = src.slice(i, nl);
    const eq = line.indexOf('=');
    if (/^[ \t]*(#|$)/.test(line) || eq === -1) { i = nl + 1; continue; }
    let key = trim(line.slice(0, eq));
    if (key.startsWith('export ')) key = trim(key.slice(7));
    let p = i + eq + 1;
    while (p < nl && /[ \t]/.test(src[p])) p++;
    const q = src[p];
    if (key === '' && nl > i + eq + 1) { i = nl + 1; continue; } // though a bare `=` is a variable without a name, as in Node
    if (q === '"' || q === "'" || q === '`') {
      const close = src.indexOf(q, p + 1);
      if (close !== -1) {
        let v = src.slice(p + 1, close);
        if (q === '"') v = v.replaceAll('\\n', '\n');
        found.set(key, v);
        const next = src.indexOf('\n', close);
        i = next === -1 ? src.length : next + 1;
        continue;
      }
    }
    let v = src.slice(p, nl);
    const hash = v.indexOf('#');
    if (hash !== -1) v = v.slice(0, hash);
    found.set(key, trim(v));
    i = nl + 1;
  }
  const out = { __proto__: null };
  for (const key of [...found.keys()].sort(byCodePoints)) out[key] = found.get(key);
  return out;
}
module.exports = { parse };
