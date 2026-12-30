'use strict';
// Splits JavaScript source into tokens, as far as it goes: input may still be incomplete. Used
// for colors, for finding what to complete and for reading import statements; whether input is
// valid is up to the engine's parser.
const { inspect } = require('internal/inspect');

const keywords = new Set(('break case catch class const continue debugger default delete do else export extends false finally for function if import in instanceof new null return super switch this throw ' +
  'true try typeof var void while with').split(' '));
/** After these a `/` starts a regular expression. */
const operatorWords = new Set('case delete do else in instanceof new return throw typeof void yield await of'.split(' '));

const patterns = [
  ['space', /[\s\ufeff]+/uy],
  ['comment', /\/\/[^\n\r\u2028\u2029]*|\/\*[^]*?\*\//uy],
  ['name', /#?(?:[\p{ID_Start}$_]|\\u[0-9a-fA-F]{4}|\\u\{[0-9a-fA-F]+\})(?:[\p{ID_Continue}$\u200c\u200d]|\\u[0-9a-fA-F]{4}|\\u\{[0-9a-fA-F]+\})*/uy],
  ['number', /0[xX][\da-fA-F_]+n?|0[oO][0-7_]+n?|0[bB][01_]+n?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?n?/uy],
  ['string', /'(?:[^'\\\n\r]|\\(?:\r\n|[^]))*'|"(?:[^"\\\n\r]|\\(?:\r\n|[^]))*"/uy],
  ['punctuator', /\?\.(?!\d)|\.\.\.|=>|>>>=|\*\*=|<<=|>>=|>>>|&&=|\|\|=|\?\?=|[=!]==?|\+\+|--|&&|\|\||\?\?|\*\*|<<|>>|[-+*/%&|^<>]=|[-+*/%&|^<>=!~?:;,.(){}[\]@]/uy],
];
const regexp = /\/(?![*/])(?:[^\\/[\n\r]|\\[^\n\r]|\[(?:[^\]\\\n\r]|\\[^\n\r])*\])+\/[\p{ID_Continue}$]*/uy;
const nameStart = /[\p{ID_Start}$_\\]/uy;
const templatePart = /(?:[^`\\$]|\\[^]|\$(?!\{))*(?:`|\$\{)/uy;

/**
 * { tokens: [{ type, text, start, end }], complete }; `complete` is false when the source ends
 * within a token or has something that is none. With `strict`, tokens end at the first that no program can have.
 */
function tokenize(source, strict = false) {
  const tokens = [], braces = []; // for each open brace: whether it belongs to a template
  let at = 0, last;
  const add = (type, end) => {
    const token = { type, text: source.slice(at, end), start: at, end };
    tokens.push(token);
    if (type !== 'space' && type !== 'comment') last = token;
    at = end;
  };
  const template = (from) => {
    templatePart.lastIndex = from;
    const m = templatePart.exec(source);
    if (m === null) return false;
    if (m[0].endsWith('${')) braces.push(true);
    add('template', templatePart.lastIndex);
    return true;
  };
  scan: while (at < source.length) {
    const c = source[at];
    if (c === '`') { if (template(at + 1)) continue; return { tokens, complete: false }; }
    if (c === '}' && braces.pop()) { if (template(at + 1)) continue; return { tokens, complete: false }; }
    if (c === '{') braces.push(false);
    if (c === '/' && !endsValue(last)) {
      regexp.lastIndex = at;
      const ends = regexp.test(source);
      if (strict && !(ends && isRegExp(source.slice(at, regexp.lastIndex))) && !source.startsWith('//', at) && !(source.startsWith('/*', at) && source.includes('*/', at + 2))) break;
      if (ends) { add('regexp', regexp.lastIndex); continue; }
    }
    if (strict && c === '@') break;
    for (const [type, pattern] of patterns) {
      pattern.lastIndex = at;
      if (!pattern.test(source)) continue;
      if (strict && type === 'number' && (nameStart.lastIndex = pattern.lastIndex, nameStart.test(source))) break scan;
      add(type, pattern.lastIndex);
      continue scan;
    }
    return { tokens, complete: false };
  }
  return { tokens, complete: at === source.length };
}
function isRegExp(text) {
  const end = text.lastIndexOf('/');
  try { return new RegExp(text.slice(1, end), text.slice(end + 1)) !== undefined; } catch { return false; }
}

const endsValue = (token) => token !== undefined &&
  (token.type === 'punctuator' ? [')', ']', '}'].includes(token.text) : token.type === 'name' ? !operatorWords.has(token.text) : !(token.type === 'template' && token.text.endsWith('${')));

function styleOf({ type, text }) {
  if (type === 'comment') return 'undefined';
  if (type === 'number') return text.endsWith('n') && !/^0[xX]/.test(text) ? 'bigint' : 'number';
  if (type === 'string') return 'string';
  if (type === 'regexp') return 'regexp';
  if (type !== 'name') return undefined;
  switch (text) {
    case 'true': case 'false': return 'boolean';
    case 'null': return 'null';
    case 'undefined': return 'undefined';
    case 'NaN': case 'Infinity': return 'number';
    case 'Symbol': return 'symbol';
    case 'Date': return 'date';
    case 'import': case 'export': return 'module';
    default: return keywords.has(text) ? 'special' : undefined;
  }
}

/** Adds the colors that util.inspect() uses for values. */
function highlight(code) {
  let out = '', end = 0;
  const paint = (text, style) => {
    const color = style && inspect.styles[style], codes = inspect.colors[color];
    out += typeof color === 'function' ? color(text) : codes === undefined ? text : `\u001b[${codes[0]}m${text}\u001b[${codes[1]}m`;
  };
  if (code.startsWith('#!')) { ({ length: end } = /^[^\n\r]*/.exec(code)[0]); paint(code.slice(0, end), 'undefined'); }
  const from = end;
  for (const token of tokenize(code.slice(from), true).tokens) {
    const { type, text } = token;
    end = from + token.end;
    if (type === 'template') { // the marks around it are apart, and those of its values have no color
      const opens = text[0] === '`', closes = text.at(-1) === '`';
      if (opens) paint('`', 'string'); else out += '}';
      paint(text.slice(1, closes ? -1 : -2), 'string');
      if (closes) paint('`', 'string'); else out += '${';
    } else paint(text, styleOf(token));
  }
  // what ends too soon
  let rest = code.slice(end);
  if (rest[0] === '`') { paint('`', 'string'); rest = rest.slice(1); }
  return out + rest;
}

module.exports = { tokenize, highlight };
