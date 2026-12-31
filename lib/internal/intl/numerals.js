'use strict';
// The signs and patterns with which a language writes numbers, from ICU's bundles (tools/gen_numbers.mjs). They depend on the digits, too: what is not
// there for some is that of the Latin ones. Which of them count follows ICU's DecimalFormatSymbols, CompactData and ParsedPatternInfo (see NOTICE).
const { languageOf, unpack } = require('internal/intl/chains'), { append } = require('internal/intl/locale');

const files = new Map();
/** What a bundle says itself. */
function own(bundle) {
  const language = languageOf(bundle);
  let file = files.get(language);
  if (file === undefined) { file = require('internal/builtins')(`internal/intl/numbers/${language}`); files.set(language, file = typeof file === 'string' ? unpack(file) : file); }
  return file[bundle];
}
/** The first thing that the bundles have for some digits in a table. */
function find(chain, digits, table, name) {
  for (const bundle of chain) {
    const all = own(bundle)?.[digits]?.[table], v = name === undefined ? all : all?.[name];
    if (v === undefined) continue;
    if (v[0] === '@') { const [other, , key] = v.slice(1).split('/'); return find(chain, other, table, key); }
    return v;
  }
  return digits === 'latn' ? undefined : find(chain, 'latn', table, name);
}
const NAMES = ['decimal', 'group', 'minusSign', 'plusSign', 'percentSign', 'nan', 'infinity', 'exponential', 'approximatelySign'], DECIMAL = 0, GROUP = 1, MINUS = 2, PLUS = 3, PERCENT = 4, NAN = 5, INFINITE = 6, EXPONENT = 7, ABOUT = 8;
const known = new Map();
/** Something found once for a language and its digits. */
function once(chain, digits, what, make) {
  const key = `${chain[0]} ${digits} ${what}`;
  let v = known.get(key);
  if (v === undefined) { if (known.size > 300) known.clear(); known.set(key, v = make()); }
  return v;
}
/** The signs, in the order of the names above. */
const signsOf = (chain, digits) => once(chain, digits, 'signs', () => NAMES.map((name) => find(chain, digits, 'symbols', name)));
/** Those for an amount of money, and the pattern if there is one that goes before the language's: [signs, pattern]. */
function signsOfMoney(chain, digits, currency) {
  const ownOf = (code) => { for (const bundle of chain) { const v = own(bundle)?.own?.[code]; if (v !== undefined) return v; } return undefined; };
  // (in ICU that of the region's currency stays if another one has none)
  const usual = own(chain[0])?.usual, special = ownOf(currency) || (usual !== undefined && ownOf(usual));
  if (special) return [signsOf(chain, digits).with(DECIMAL, special[1]).with(GROUP, special[2]), special[0]];
  return [once(chain, digits, 'money', () => { const signs = signsOf(chain, digits); return signs.with(DECIMAL, find(chain, digits, 'symbols', 'currencyDecimal') ?? signs[DECIMAL]).with(GROUP, find(chain, digits, 'symbols', 'currencyGroup') ?? signs[GROUP]); }), undefined];
}
/** What stands between two numbers. */
const betweenOf = (chain, digits) => { const text = find(chain, digits, 'range'); return text.slice(3, -3); };
/** How many digits before the first group are the least that are grouped, usually. */
function leastOf(chain) { for (const bundle of chain) { const v = own(bundle)?.least; if (v !== undefined) return v; } return 1; }
/** The pattern for a name of a currency beside a number ({1} beside {0}). */
function wideOf(chain, category) {
  for (const k of [category, 'other']) for (const bundle of chain) { const v = own(bundle)?.wide?.[k]; if (v !== undefined) return v; }
  return '{0} {1}';
}
/** The symbol for a currency, the usual or the narrow one. */
function symbolOf(chain, currency, isNarrow) {
  for (const which of isNarrow ? ['narrow', 'money'] : ['money']) for (const bundle of chain) { const v = own(bundle)?.[which]?.[currency]; if (v !== undefined) return v; }
  return currency;
}
/** The pattern for the sign for percent as a unit; `display` is "short" or "narrow". */
function percentOf(chain, display, category) {
  for (const k of [category, 'other']) for (const width of display === 'narrow' ? ['narrow', 'short'] : ['short']) for (const bundle of chain) { const v = own(bundle)?.percent?.[width]?.[k]; if (v !== undefined) return v; }
  return '{0}%';
}

// ---- patterns

/** The pieces of what stands before or after a number: { type, value }, where a sign has no value yet. */
function piecesOf(text) {
  const pieces = [];
  let literal = '', quoted = false;
  const flush = () => { if (literal !== '') { append(pieces, { type: 'literal', value: literal }); literal = ''; } };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") { if (text[i + 1] === "'") { literal += c; i++; } else quoted = !quoted; continue; }
    if (quoted || !'-+%¤'.includes(c)) { literal += c; continue; }
    flush();
    append(pieces, { type: c, value: undefined });
  }
  flush();
  return pieces;
}
const parsed = new Map();
/** A pattern: { plain, negative (each what is before and after the number), groups: [digits of the first, of the others], empty: whether there is no number in it }. */
function parse(pattern) {
  let out = parsed.get(pattern);
  if (out !== undefined) return out;
  const halves = [];
  let from = 0, quoted = false, begin = -1, end = -1;
  const half = (to) => { if (begin === -1) begin = end = to; append(halves, [piecesOf(pattern.slice(from, begin)), piecesOf(pattern.slice(end, to)), pattern.slice(begin, end)]); };
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "'") quoted = !quoted;
    else if (quoted) continue;
    else if (c === ';') { half(i); from = i + 1; begin = end = -1; } else if (c === '#' || c === '0' || (begin !== -1 && end === i && (c === ',' || c === '.'))) { if (begin === -1) begin = i; end = i + 1; }
  }
  half(pattern.length);
  const [plain, negative] = halves, whole = plain[2].split('.')[0].split(',');
  out = { __proto__: null, plain, negative, groups: whole.length === 1 ? undefined : [whole.at(-1).length, whole.length > 2 ? whole.at(-2).length : whole.at(-1).length], empty: plain[2] === '' };
  parsed.set(pattern, out);
  return out;
}
/** The pattern of a kind: "decimalFormat", "percentFormat", "currencyFormat" or "accountingFormat". */
const patternOf = (chain, digits, kind) => parse(find(chain, digits, 'patterns', kind));

/**
 * The patterns for short forms of numbers: { forms, moves }, by the place of the first digit. `forms` has a pattern for each plural category ("" for that of the
 * plain number), `moves` how far the number is moved.
 */
function compactOf(chain, digits, style, kind) {
  return once(chain, digits, `${style} ${kind}`, () => {
    for (const s of style === 'long' ? ['long', 'short'] : ['short']) {
      const forms = [], moves = [];
      for (const d of digits === 'latn' ? ['latn'] : [digits, 'latn']) for (const bundle of chain) {
        const table = own(bundle)?.[d]?.[s]?.[kind];
        if (table === undefined || typeof table === 'string') continue;
        for (const size of Object.keys(table)) {
          const place = size.length - 1, to = (forms[place] ??= { __proto__: null });
          for (const category of Object.keys(table[size])) {
            if (to[category] !== undefined) continue;
            const text = table[size][category] === '0' ? '' : table[size][category], zeros = /0+/.exec(text);
            to[category] = text;
            if (!moves[place] && zeros !== null) moves[place] = zeros[0].length - place - 1;
          }
        }
      }
      if (forms.length > 0) return { forms, moves };
    }
    return { forms: [], moves: [] };
  });
}
const placeIn = ({ forms }, place) => Math.min(place, forms.length - 1);
/** How far a number whose first digit has a place is moved. */
const moveOf = (table, place) => (place < 0 ? 0 : table.moves[placeIn(table, place)] ?? 0);
/** The pattern for a moved number, or undefined if it is that of others; `one` says that it is exactly 1, `none` that it is 0. */
function formOf(table, place, category, exact) {
  const forms = place < 0 ? undefined : table.forms[placeIn(table, place)];
  return (forms && ((exact === undefined ? undefined : forms[exact]) ?? forms[category] ?? forms.other)) || undefined;
}
module.exports = { signsOf, signsOfMoney, betweenOf, leastOf, wideOf, symbolOf, percentOf, parse, patternOf, compactOf, moveOf, formOf, DECIMAL, GROUP, MINUS, PLUS, PERCENT, NAN, INFINITE, EXPONENT, ABOUT };
