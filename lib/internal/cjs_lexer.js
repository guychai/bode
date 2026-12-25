'use strict';
// Finds what a CommonJS module exports without running it, for `import { name } from 'cjs'`.
// Recognizes the forms that Node's cjs-module-lexer does, which are those tools generate.

const STRING = String.raw`'(?:[^'\\\n]|\\[^])*'|"(?:[^"\\\n]|\\[^])*"`;
const ID = String.raw`[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*`;
const REQUIRE = String.raw`require\s*\(\s*(${STRING})\s*\)`;
// a slash starts a regular expression where no value has just ended
const noise = new RegExp(String.raw`\/\*[^]*?\*\/|\/\/[^\n]*|(?<=(?:^|[=(,:;!&|?{}[+\-*~^<>%\n]|\breturn|\btypeof)\s*)\/(?:[^\\/[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/|${STRING}|[\`{}]`, 'g');
const templateText = /(?:[^`\\$]|\\[^]|\$(?!\{))*(`|\$\{|$)/y;
/** The source without comments, regular expressions and the text of templates. */
function strip(source) {
  let out = '', last = 0;
  const open = []; // for each `${` around: how many braces were opened in it
  noise.lastIndex = 0;
  for (let m; (m = noise.exec(source)) !== null;) {
    const c = m[0][0];
    if (c === '{') { if (open.length > 0) open[open.length - 1]++; continue; }
    if (c === '"' || c === "'") continue;
    if (c === '}' && (open.length === 0 || open[open.length - 1]-- > 0)) continue;
    out += source.slice(last, m.index);
    last = noise.lastIndex;
    if (c === '/') { out += ' '; continue; }
    if (c === '}') open.pop();
    templateText.lastIndex = last;
    const t = templateText.exec(source);
    out += ';';
    if (t[1] === '${') open.push(0);
    noise.lastIndex = last = templateText.lastIndex;
  }
  return out + source.slice(last);
}

const EXPORTS = String.raw`(?<![\w$.])(?:module\s*\.\s*)?exports`;
const RETURNS = String.raw`\(\s*\)\s*\{\s*return\s+${ID}(?:\s*\.\s*${ID}|\s*\[\s*(?:${STRING})\s*\])?\s*;?\s*\}`;
const form = new RegExp([
  String.raw`(?<![\w$.])module\s*\.\s*exports\s*=\s*(?:(?<literal>\{)|require\s*\(\s*(?<direct>${STRING})\s*\))`,
  String.raw`${EXPORTS}\s*(?:\.\s*(?<name>${ID})|\[\s*(?<key>${STRING})\s*\])\s*=`,
  String.raw`(?<![\w$.])Object\s*\.\s*defineProperty\s*\(\s*(?:module\s*\.\s*)?exports\s*,\s*(?<defined>${STRING})\s*,\s*\{\s*(?:enumerable\s*:\s*(?:true|!0)\s*,\s*)?(?:value\s*:|get\s*(?::\s*function\s*(?:${ID})?\s*)?${RETURNS})`,
  String.raw`(?:__exportStar|__export|tslib(?:_\d+)?\.__exportStar)\s*\(\s*require\s*\(\s*(?<star>${STRING})\s*\)`,
  // Babel's export *: Object.keys(_mod).forEach(function (key) { ... exports[key] = _mod[key] ... })
  String.raw`Object\s*\.\s*keys\s*\(\s*(?<all>${ID})\s*\)\s*\.\s*forEach\s*\(\s*function\s*\(\s*(?<k>${ID})\s*\)\s*\{\s*if\s*\(\s*\k<k>\s*===?\s*['"]default['"]`,
  STRING,
].join('|'), 'gu');
const spread = new RegExp(String.raw`\s*\.\.\.\s*(?:${REQUIRE}|${ID})\s*(,?)`, 'yu');
const property = new RegExp(String.raw`\s*(?:(${ID})|(${STRING}))\s*(?:(,|\})|(:\s*(?:${ID})\s*)(,?)|(:?))`, 'yu');

/** The names a CommonJS module exports, and the modules it re-exports. */
function parseExports(source) {
  const names = new Set(), reexports = new Set();
  if (!source.includes('export')) return { names, reexports: [] };
  const src = strip(source);
  const add = (text) => { const n = unquote(text); if (n.isWellFormed()) names.add(n); };
  let direct;
  form.lastIndex = 0;
  for (let m; (m = form.exec(src)) !== null;) {
    const g = m.groups;
    if (g.name ?? g.key ?? g.defined) add(g.name ?? g.key ?? g.defined);
    else if (g.direct) direct = unquote(g.direct);
    else if (g.star) reexports.add(unquote(g.star));
    else if (g.all) {
      const from = new RegExp(String.raw`\b(?:var|let|const)\s+${g.all.replaceAll('$', '\\$')}\s*=\s*(?:[\w$]+\s*\(\s*)?${REQUIRE}`).exec(src);
      if (from) reexports.add(unquote(from[1]));
    } else if (g.literal) form.lastIndex = literal(src, form.lastIndex, add, reexports);
  }
  if (direct !== undefined) reexports.add(direct);
  return { names, reexports: [...reexports] };
}
/** The keys of an object literal, up to the first whose value is not a plain name. */
function literal(src, at, add, reexports) {
  for (;;) {
    spread.lastIndex = property.lastIndex = at;
    const s = spread.exec(src);
    if (s) {
      if (s[1] !== undefined) reexports.add(unquote(s[1]));
      at = spread.lastIndex;
      if (s[2] === '') return at;
      continue;
    }
    const p = property.exec(src);
    if (!p || p[6] === ':' || (p[2] !== undefined && p[4] === undefined) || (p[1] === 'get' && p[3] === undefined && p[4] === undefined)) return at;
    add(p[1] ?? p[2]);
    at = property.lastIndex;
    if (p[3] !== ',' && p[5] !== ',') return at;
  }
}
function unquote(s) {
  if (s[0] !== '"' && s[0] !== "'") return s;
  return s.slice(1, -1).replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|([^]))/gi, (_, a, b, c, d) => (d === undefined ? String.fromCodePoint(parseInt(a ?? b ?? c, 16)) : ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' })[d] ?? d));
}

module.exports = { parseExports };
