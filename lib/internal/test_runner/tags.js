'use strict';
// Tags of tests, and the expressions of --experimental-test-tag-filter: tags in which * stands for
// anything, with not, and, or (or !, &&, ||) and parentheses.
const { codes: { ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateArray, validateString } = require('internal/validators');
const { emitExperimentalWarning } = require('internal/util');

const emptyTags = Object.freeze([]);
const reserved = /^(?:and|or|not)$/i;

/** The tags of one test: lower case, each once. */
function checkTags(tags, name) {
  validateArray(tags, name);
  if (tags.length === 0) return emptyTags;
  emitExperimentalWarning('Test tags');
  const out = new Set();
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i], at = `${name}[${i}]`;
    validateString(tag, at);
    if (tag === '') throw new ERR_INVALID_ARG_VALUE(at, tag, 'must not be empty');
    if (/[\t-\r &|!()*]/.test(tag)) throw new ERR_INVALID_ARG_VALUE(at, tag, "contains a forbidden character. Tags must not contain whitespace, operator characters (&, |, !, (, ), *), or be the reserved words 'and', 'or', or 'not'");
    if (reserved.test(tag)) throw new ERR_INVALID_ARG_VALUE(at, tag, "must not be the reserved word 'and', 'or', or 'not'");
    out.add(tag.toLowerCase());
  }
  return Object.freeze([...out]);
}

function tokenize(source, fail) {
  const tokens = [], re = /[\t-\r ]+|(&&?)|(\|\|?)|(!)|(\()|(\))|[^\t-\r &|!()]+/y;
  for (let pos = 0; pos < source.length; pos = re.lastIndex) {
    re.lastIndex = pos;
    const [text, and, or, not, open, close] = re.exec(source), word = text.toLowerCase();
    if (text === '&' || text === '|') fail(`unexpected '${text}' at position ${pos}; use '${text}${text}' or '${text === '&' ? 'and' : 'or'}'`);
    let type = 'IDENT';
    if (and || word === 'and') type = 'AND';
    else if (or || word === 'or') type = 'OR';
    else if (not || word === 'not') type = 'NOT';
    else if (open) type = 'LPAREN';
    else if (close) type = 'RPAREN';
    else if (/^[\t-\r ]/.test(text)) continue;
    tokens.push({ type, word, pos });
  }
  tokens.push({ type: 'EOF', pos: source.length });
  return tokens;
}
/** An expression as a function that takes a list of tags. */
function parse(source, name) {
  validateString(source, name);
  const fail = (what) => { throw new ERR_INVALID_ARG_VALUE(name, source, what); };
  if (source.trim() === '') fail('must not be empty');
  const tokens = tokenize(source, fail);
  let i = 0;
  const chain = (type, operand, join) => () => {
    let left = operand();
    while (tokens[i].type === type) { i++; left = join(left, operand()); }
    return left;
  };
  const and = chain('AND', unary, (a, b) => (tags) => a(tags) && b(tags));
  const or = chain('OR', and, (a, b) => (tags) => a(tags) || b(tags));
  function unary() {
    const { type, word, pos } = tokens[i++];
    switch (type) {
      case 'NOT': {
        if (tokens[i].type === 'EOF') fail(`expected operand after 'not' at position ${pos}`);
        const e = unary();
        return (tags) => !e(tags);
      }
      case 'LPAREN': {
        if (tokens[i].type === 'EOF') fail(`unmatched '(' at position ${pos}`);
        const e = or();
        if (tokens[i].type !== 'RPAREN') fail(`expected ')' at position ${tokens[i].pos}`);
        i++;
        return e;
      }
      case 'IDENT': {
        if (!word.includes('*')) return (tags) => tags.includes(word);
        const re = new RegExp(`^${word.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
        return (tags) => tags.some((tag) => re.test(tag));
      }
      default: return fail(`unexpected token '${type}' at position ${pos}`);
    }
  }
  const e = or();
  if (tokens[i].type !== 'EOF') fail(`unexpected token at position ${tokens[i].pos}`);
  return e;
}
const matches = (filters, tags) => filters.every((f) => f(tags));
module.exports = { emptyTags, checkTags, parse, matches };
