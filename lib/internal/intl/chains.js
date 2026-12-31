'use strict';
// The bundles of ICU in which a language's dates and numbers stand (dates/, numbers/): which of them count for a locale, and what they say.
const { append, unpack } = require('internal/intl/locale'), { available } = require('internal/intl/tables');

let parents;
const chains = new Map();
/** The bundles that count for a locale, the nearest first. */
function chainOf(tag) {
  let chain = chains.get(tag);
  if (chain !== undefined) return chain;
  if (parents === undefined) {
    const lists = require('internal/intl/parents');
    parents = new Map();
    for (const parent of Object.keys(lists)) for (const name of lists[parent].split(' ')) parents.set(name, parent);
  }
  chain = [];
  // (of some languages nothing but the rules for plurals is known)
  for (let name = available.has(tag) ? tag.replace(/-/g, '_') : 'root'; name !== 'root';) {
    const parent = parents.get(name);
    if (parent?.[0] === '=') { name = parent.slice(1); continue; }
    append(chain, name);
    const at = name.lastIndexOf('_');
    name = parent ?? (at === -1 ? 'root' : name.slice(0, at));
  }
  append(chain, 'root');
  chains.set(tag, chain);
  return chain;
}
const languageOf = (bundle) => { const at = bundle.indexOf('_'); return at === -1 ? bundle : bundle.slice(0, at); };
module.exports = { chainOf, languageOf, unpack };
