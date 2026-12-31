// Writes down which regular expressions a program uses, how often, and some of the texts that it gives them: NODE_OPTIONS=--require=.../rx_record.cjs RX_OUT=folder.
// tools/bench/regexps.mjs plays them back.
'use strict';
const fs = require('node:fs'), path = require('node:path'), { threadId } = require('node:worker_threads');
const P = RegExp.prototype, SAMPLES = 24, WINDOW = 4000;
const seen = new Map(), get = Map.prototype.get, set = Map.prototype.set, apply = Reflect.apply;
const flagsOf = Object.getOwnPropertyDescriptor(P, 'flags').get, sourceOf = Object.getOwnPropertyDescriptor(P, 'source').get;
let inside = false, chance = 1;
const random = () => { chance = (Math.imul(chance, 1103515245) + 12345) >>> 0; return chance / 4294967296; };

function note(kind, re, text, more) {
  let source, flags;
  try { source = apply(sourceOf, re, []); flags = apply(flagsOf, re, []); } catch { return; }
  const key = `${kind}\0${flags}\0${source}`;
  let e = apply(get, seen, [key]);
  if (e === undefined) apply(set, seen, [key, e = { kind, source, flags, calls: 0, units: 0, more, samples: [] }]);
  const at = /[gy]/.test(flags) && (kind === 'exec' || kind === 'test') ? re.lastIndex >>> 0 : 0;
  e.calls++;
  e.units += Math.max(0, text.length - at);
  const i = e.samples.length < SAMPLES ? e.samples.length : Math.floor(random() * e.calls);
  if (i >= SAMPLES) return;
  // (of long texts only the part around the place)
  const from = at > WINDOW ? at - 64 : 0;
  e.samples[i] = [text.length - from > 2 * WINDOW && at > 0 ? text.slice(from, at + WINDOW) : text.slice(from, 40000), at - from];
}
const wrap = (name, kind) => {
  const real = P[name];
  Object.defineProperty(P, name, { configurable: true, writable: true, enumerable: false, value: { f(a, b) {
    if (inside || typeof a !== 'string' || !(this instanceof RegExp)) return apply(real, this, arguments);
    inside = true;
    try { note(kind, this, a, typeof b === 'string' ? b : typeof b); } finally { inside = false; }
    // what it calls itself does not count, but what the callback does
    if (kind === 'exec') return apply(real, this, arguments);
    const args = [...arguments];
    if (typeof b === 'function') args[1] = function () { const was = inside; inside = false; try { return apply(b, this, arguments); } finally { inside = was; } };
    inside = true;
    try { return apply(real, this, args); } finally { inside = false; }
  } }.f });
};
for (const [name, kind] of [['exec', 'exec'], ['test', 'test'], [Symbol.replace, 'replace'], [Symbol.split, 'split'], [Symbol.match, 'match'], [Symbol.search, 'search'], [Symbol.matchAll, 'matchAll']]) wrap(name, kind);

process.on('exit', () => {
  inside = true;
  const list = [...seen.values()].sort((a, b) => b.calls - a.calls);
  if (list.length > 0) fs.writeFileSync(path.join(process.env.RX_OUT, `${process.pid}-${threadId}.json`), JSON.stringify(list));
});
