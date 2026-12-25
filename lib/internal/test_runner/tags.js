'use strict';
// Expressions of --experimental-test-tag-filter: tags with globs, !, && and ||, and parentheses.
const { codes: { ERR_INVALID_ARG_VALUE } } = require('internal/errors');

function parse(source) {
  const tokens = source.match(/\(|\)|&&|\|\||!|[^\s()!&|]+|[&|]/g) ?? [];
  let i = 0;
  const fail = (what) => { throw new ERR_INVALID_ARG_VALUE('--experimental-test-tag-filter', source, what); };
  const word = (t, w) => t !== undefined && t.toLowerCase() === w;
  function or() { let l = and(); while (tokens[i] === '||' || word(tokens[i], 'or')) { i++; const a = l, b = and(); l = (tags) => a(tags) || b(tags); } return l; }
  function and() { let l = unary(); while (tokens[i] === '&&' || word(tokens[i], 'and')) { i++; const a = l, b = unary(); l = (tags) => a(tags) && b(tags); } return l; }
  function unary() {
    const t = tokens[i++];
    if (t === undefined) fail('unexpected end of expression');
    if (t === '!' || word(t, 'not')) { const e = unary(); return (tags) => !e(tags); }
    if (t === '(') { const e = or(); if (tokens[i++] !== ')') fail("expected ')'"); return e; }
    if ([')', '&&', '||', '&', '|'].includes(t) || word(t, 'and') || word(t, 'or')) fail(`unexpected token '${t}'`);
    const re = new RegExp(`^${t.toLowerCase().replace(/[.+?^${}[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    return (tags) => tags.some((tag) => re.test(tag));
  }
  const e = or();
  if (i < tokens.length) fail(`unexpected token '${tokens[i]}'`);
  return e;
}
/** One predicate for several expressions: all must hold. */
const compile = (sources) => { const all = sources.map(parse); return (tags) => all.every((f) => f(tags)); };
module.exports = { parse, compile };
