'use strict';
// What a context of node:vm has of its own of the library: Intl and WebAssembly, so that their classes, results, errors and promises
// are those of the context. This file runs in the realm of the context, for each one again, as a function of (main, compile, makeSys,
// process): `main` is require() of the main realm, compile() makes a module a function of this realm, and makeSys() gives the
// natives for this realm: there are many, so only once something needs them.

const loaded = { __proto__: null };
let natives;
/** Tables and helpers whose objects no program gets to see stay those of the main realm. */
const isOwn = (id) => id === 'internal/wasm' || (id.startsWith('internal/intl/') && !/_|\/(?:locales|dates|numbers|zones)\/|\/(?:likely|tags|shared|tables|marks|parents|places|rules)$/.test(id));
function requireHere(id) {
  let m = loaded[id];
  if (m !== undefined) return m.exports;
  if (!isOwn(id)) return (loaded[id] = { exports: main(id) }).exports;
  m = loaded[id] = { id, exports: {}, loaded: false };
  // (the first one, which each context needs at once, has no use for them)
  if (id !== 'internal/intl/index') natives ??= makeSys();
  try { compile(id, 'exports, require, module, process, sys')(m.exports, requireHere, m, process, natives); } catch (err) { delete loaded[id]; throw err; }
  m.loaded = true;
  return m.exports;
}
loaded['internal/builtins'] = { exports: requireHere };
return requireHere;
