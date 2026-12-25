'use strict';
// .env files.

/** The variables a .env file sets. */
function parse(content) {
  const out = {};
  const src = content.replace(/\r\n?/g, '\n');
  let i = 0;
  while (i < src.length) {
    let nl = src.indexOf('\n', i);
    if (nl === -1) nl = src.length;
    const line = src.slice(i, nl);
    const eq = line.indexOf('=');
    if (/^\s*(#|$)/.test(line) || eq === -1) { i = nl + 1; continue; }
    let key = line.slice(0, eq).trim();
    if (key.startsWith('export ')) key = key.slice(7).trim();
    let p = i + eq + 1;
    while (p < nl && /[ \t]/.test(src[p])) p++;
    const q = src[p];
    if (key === '') { i = nl + 1; continue; }
    if (q === '"' || q === "'" || q === '`') {
      const close = src.indexOf(q, p + 1);
      if (close !== -1) {
        let v = src.slice(p + 1, close);
        if (q === '"') v = v.replaceAll('\\n', '\n');
        out[key] = v;
        const next = src.indexOf('\n', close);
        i = next === -1 ? src.length : next + 1;
        continue;
      }
    }
    let v = src.slice(p, nl);
    const hash = v.indexOf('#');
    if (hash !== -1) v = v.slice(0, hash);
    out[key] = v.trim();
    i = nl + 1;
  }
  return out;
}
module.exports = { parse };
