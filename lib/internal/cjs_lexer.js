'use strict';
// Finds what a CommonJS module exports without running it, for `import { name } from 'cjs'`.
// Recognizes the forms in the grammar of cjs-module-lexer, which Node follows: they are those that tools generate.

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
    if (c === '/') { out += m[0][1] === '/' || m[0][1] === '*' ? ' ' : '/ '; continue; }
    if (c === '}') open.pop();
    templateText.lastIndex = last;
    const t = templateText.exec(source);
    out += ';';
    if (t[1] === '${') open.push(0);
    noise.lastIndex = last = templateText.lastIndex;
  }
  return out + source.slice(last);
}

const EXPORTS = String.raw`(?:module\s*\.\s*)?exports`;
const GETTER = String.raw`get\s*(?::\s*function\s*(?:${ID})?\s*)?\(\s*\)\s*\{\s*return\s+`;
const HAS_OWN = (key) => String.raw`Object\s*\.\s*(?:prototype\s*\.\s*)?hasOwnProperty\s*\.\s*call\s*\(\s*${ID}\s*,\s*${key}\s*\)`;
// `export * from` as Babel and TypeScript write it: a loop over the keys of the module that copies all but a few
const K = String.raw`\k<k>`, ALL = String.raw`\k<all>`, COPIED = String.raw`${ALL}\s*\[\s*${K}\s*\]`, RETURN = String.raw`\)\s*return\s*;?\s*`;
const COPY_LOOP = String.raw`(?<![\w$.])Object\s*\.\s*keys\s*\(\s*(?<all>${ID})\s*\)\s*\.\s*forEach\s*\(\s*function\s*\(\s*(?<k>${ID})\s*\)\s*\{\s*if\s*\(\s*(?:` +
  String.raw`${K}\s*===\s*['"]default['"]\s*\|\|\s*${K}\s*===\s*['"]__esModule['"]\s*${RETURN}(?:if\s*\(\s*${HAS_OWN(K)}\s*${RETURN})?` +
  String.raw`(?:if\s*\(\s*${K}\s+in\s+${EXPORTS}\s*&&\s*${EXPORTS}\s*\[\s*${K}\s*\]\s*===\s*${COPIED}\s*${RETURN})?|` +
  String.raw`${K}\s*!==\s*['"]default['"]\s*(?:&&\s*!\s*(?:${HAS_OWN(K)}|${ID}\s*\.\s*hasOwnProperty\s*\(\s*${K}\s*\))\s*)?\)\s*)(?:` +
  String.raw`${EXPORTS}\s*\[\s*${K}\s*\]\s*=\s*${COPIED}\s*;?|` +
  String.raw`Object\s*\.\s*defineProperty\s*\(\s*${EXPORTS}\s*,\s*${K}\s*,\s*\{\s*enumerable\s*:\s*true\s*,\s*${GETTER}${COPIED}\s*;?\s*\}\s*,?\s*\}\s*\)\s*;?)\s*\}\s*\)`;
const form = new RegExp([
  String.raw`(?<![\w$.])module\s*\.\s*exports\s*=\s*(?:(?<literal>\{)|require\s*\(\s*(?<direct>${STRING})\s*\))?`,
  String.raw`(?<![\w$.])${EXPORTS}\s*(?:\.\s*(?<name>${ID})|\[\s*(?<key>${STRING})\s*\])\s*=`,
  // a getter that does more than this might have an effect
  String.raw`(?<![\w$.])Object\s*\.\s*defineProperty\s*\(\s*${EXPORTS}\s*,\s*(?<defined>${STRING})\s*,\s*\{\s*(?:enumerable\s*:\s*true\s*,\s*)?(?:value\s*:|${GETTER}${ID}(?:\s*\.\s*${ID}|\s*\[\s*(?:${STRING})\s*\])?\s*;?\s*\}\s*,?\s*\}\s*\))`,
  String.raw`(?<![\w$])__export(?:Star)?\(require\s*\(\s*(?<star>${STRING})\s*\)`,
  String.raw`(?:var|let|const) +(?<bound>${ID}) *= *(?:_interopRequireWildcard\()?require\s*\(\s*(?<from>${STRING})\s*\)`,
  COPY_LOOP,
  STRING,
].join('|'), 'gu');
const spread = new RegExp(String.raw`\s*\.\.\.(?:${REQUIRE}|${ID})\s*(,?)`, 'yu');
const property = new RegExp(String.raw`\s*(?:(?<name>${ID})\s*(?::\s*(?<value>${ID})?)?|(?<key>${STRING})\s*(?::\s*(?<named>${ID})?)?)(?:(?<comma>,)|(?<end>\}))?`, 'yu');
const brackets = new RegExp(String.raw`${STRING}|[(){}]`, 'g');

/** The names a CommonJS module exports, and the modules it re-exports. */
function parseExports(source) {
  const names = new Set(), bound = new Map();
  let reexports = new Set(), depth = 0, seen = 0;
  if (!source.includes('export')) return { names, reexports: [] };
  const src = strip(source);
  const add = (text) => { const n = unquote(text); if (n.isWellFormed()) names.add(n); };
  /** Whether the code there is outside of every function, block and argument list. */
  const isTopLevel = (index) => {
    brackets.lastIndex = seen;
    for (let m; (m = brackets.exec(src)) !== null && m.index < index; seen = brackets.lastIndex) if (m[0] === '(' || m[0] === '{') depth++; else if (m[0] === ')' || m[0] === '}') depth--;
    return depth === 0;
  };
  form.lastIndex = 0;
  for (let m; (m = form.exec(src)) !== null;) {
    const g = m.groups;
    if (g.name ?? g.key) add(g.name ?? g.key);
    else if (g.defined) add(g.defined); else if (m[0][0] === 'm') {
      reexports = new Set(); // the last assignment is the one that counts
      if (g.direct) reexports.add(unquote(g.direct)); else if (g.literal) literal(src, form.lastIndex, add, reexports);
    } else if (g.star) { if (isTopLevel(m.index)) reexports.add(unquote(g.star)); } else if (g.bound) { if (isTopLevel(m.index)) bound.set(g.bound, unquote(g.from)); } else if (g.all && bound.has(g.all) && isTopLevel(m.index)) reexports.add(bound.get(g.all));
  }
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
      if (s[2] === '') return;
      continue;
    }
    const p = property.exec(src);
    if (!p) return;
    const { name, value, key, named, comma, end } = p.groups;
    if (value === undefined && named === undefined && p[0].includes(':', name === undefined ? p[0].indexOf(key) + key.length : 0)) return;
    if (name === 'get' && value === undefined && comma === undefined && end === undefined) return; // a getter
    if (name !== undefined) add(name); else if (named !== undefined) add(key);
    if (comma === undefined) return;
    at = property.lastIndex;
  }
}
function unquote(s) {
  if (s[0] !== '"' && s[0] !== "'") return s;
  return s.slice(1, -1).replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|([^]))/gi, (_, a, b, c, d) => (d === undefined ? String.fromCodePoint(parseInt(a ?? b ?? c, 16)) : ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' })[d] ?? d));
}

module.exports = { parseExports };
