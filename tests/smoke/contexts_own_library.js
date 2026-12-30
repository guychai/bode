'use strict';
// Intl and WebAssembly of a context are its own: what they make, return and throw belongs to that context, as in Node. jest runs all tests in contexts.
const assert = require('node:assert');
const vm = require('node:vm');

const intl = `(() => { const r = {}, I = Intl, d = new Date(0);
const see = (n, f) => { try { const v = f(); r[n] = v === null || typeof v !== 'object' && typeof v !== 'function' ? v : [v instanceof Object, Array.isArray(v) ? v instanceof Array : Object.getPrototypeOf(v) === Object.prototype]; } catch (e) { r[n] = [e.name, e instanceof Error, e.constructor === globalThis[e.name]]; } };
for (const C of ['Collator', 'DateTimeFormat', 'DisplayNames', 'DurationFormat', 'ListFormat', 'Locale', 'NumberFormat', 'PluralRules', 'RelativeTimeFormat', 'Segmenter']) {
  see(C, () => I[C]); see(C + ' prototype', () => I[C].prototype); see(C + ' locales', () => I[C].supportedLocalesOf('en')); see(C + ' options', () => new I[C]('en', { type: C === 'DisplayNames' ? 'region' : undefined }).resolvedOptions?.());
  see(C + ' bad', () => new I[C]('x_y')); see(C + ' receiver', () => I[C].prototype.resolvedOptions.call({}));
}
see('parts', () => new I.NumberFormat('en').formatToParts(1)); see('part', () => new I.NumberFormat('en').formatToParts(1)[0]); see('of dates', () => new I.DateTimeFormat('en').formatToParts(d)); see('format', () => new I.NumberFormat('en').format); see('NaN', () => new I.DateTimeFormat('en').format(NaN));
see('segment', () => [...new I.Segmenter('en').segment('a b')][0]); see('tags', () => I.getCanonicalLocales('en')); see('units', () => I.supportedValuesOf('unit')); see('nothing', () => I.supportedValuesOf('x')); see('calendars', () => new I.Locale('en').getCalendars());
see('number', () => (1).toLocaleString('x_y')); see('date', () => d.toLocaleString('x_y')); see('compare', () => 'a'.localeCompare('b', 'x_y')); see('upper', () => 'a'.toLocaleUpperCase('x_y')); see('of a text', () => Number.prototype.toLocaleString.call('x')); see('method', () => (1).toLocaleString); see('text', () => (1234.5).toLocaleString('de') + d.toLocaleDateString('de', { timeZone: 'UTC' }));
return JSON.stringify(r); })()`;
const wasm = `(async () => { const W = WebAssembly, r = {}, by = (f) => { try { f(); } catch (e) { return [e.name, e instanceof Error, e.constructor === (W[e.name] ?? globalThis[e.name]), e.message]; } };
const bytes = new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,4,4,1,112,0,1,5,3,1,0,1,6,6,1,127,1,65,0,11,7,17,4,1,102,0,0,1,109,2,0,1,103,3,0,1,116,1,0,10,4,1,2,0,11]);
const m = new W.Module(bytes), i = new W.Instance(m), { f, m: memory, g, t } = i.exports, none = new W.Tag({ parameters: [] });
r.classes = [m instanceof W.Module, i instanceof W.Instance, f instanceof Function, memory instanceof W.Memory, g instanceof W.Global, t instanceof W.Table, memory.buffer instanceof ArrayBuffer, none instanceof W.Tag, new W.Exception(none, []) instanceof W.Exception,
  new W.Memory({ initial: 1 }) instanceof W.Memory, new W.Table({ initial: 1, element: 'anyfunc' }) instanceof W.Table, new W.Global({ value: 'i32' }, 1) instanceof W.Global, W.Module.exports(m) instanceof Array, W.Module.exports(m)[0] instanceof Object, W.Module.customSections(m, 'x') instanceof Array];
r.errors = [by(() => new W.Module(new Uint8Array(3))), by(() => new W.Memory()), by(() => new W.Memory({ initial: 1, maximum: 0 })), by(() => memory.grow(1e6)), by(() => new W.Instance(m, 5)),
  by(new W.Instance(new W.Module(new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,7,5,1,1,102,0,0,10,5,1,3,0,0,11]))).exports.f)];
const promise = W.compile(bytes), both = await W.instantiate(bytes);
r.promises = [promise instanceof Promise, await promise instanceof W.Module, Object.getPrototypeOf(both) === Object.prototype, both.instance instanceof W.Instance, await W.compile(new Uint8Array(1)).catch((e) => e instanceof W.CompileError), await W.compile(1).catch((e) => e instanceof TypeError)];
return JSON.stringify(r); })()`;

// a class that is made for a function of another context takes that context's prototype, if the function has none
const other = vm.runInNewContext('globalThis');
for (const [name, ...args] of [['Collator'], ['DateTimeFormat'], ['NumberFormat'], ['PluralRules'], ['Locale', 'en'], ['DisplayNames', 'en', { type: 'region' }], ['Segmenter']]) {
  const theirs = new other.Function(), ours = function () {};
  theirs.prototype = ours.prototype = null;
  assert.strictEqual(Object.getPrototypeOf(Reflect.construct(Intl[name], args, theirs)), other.Intl[name].prototype);
  assert.strictEqual(Object.getPrototypeOf(Reflect.construct(other.Intl[name], args, ours)), Intl[name].prototype);
}

(async () => {
  for (const code of [intl, wasm]) {
    const own = await vm.runInThisContext(code), expected = Object.entries(JSON.parse(own));
    assert.ok(expected.length > 0 && !own.includes('false,false'), own);
    for (const context of [vm.createContext({}), vm.createContext(vm.constants.DONT_CONTEXTIFY)]) assert.deepStrictEqual(JSON.parse(await vm.runInContext(code, context)), JSON.parse(own));
  }
  const context = vm.createContext({ Main: Intl, main: WebAssembly });
  assert.strictEqual(vm.runInContext('Intl === Main || Intl.NumberFormat === Main.NumberFormat || WebAssembly === main || WebAssembly.Module === main.Module', context), false);
  // each works on objects of the other
  assert.strictEqual(vm.runInContext("Intl.NumberFormat.prototype.resolvedOptions.call(new Main.NumberFormat('de')).locale", context), 'de');
  assert.strictEqual(vm.runInContext('Object.getOwnPropertyDescriptor(WebAssembly.Instance.prototype, "exports").get.call(new main.Instance(new main.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))))', context) !== undefined, true);
  // the clock that a test puts in the place of Date is not the one Intl goes by
  assert.notStrictEqual(vm.runInContext("globalThis.Date = class { static now() { return 0; } }; globalThis.Map = null; new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'UTC' }).format()", vm.createContext({})), '1970');
  assert.throws(() => vm.runInContext('new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))', vm.createContext({}, { codeGeneration: { wasm: false } })), /Wasm code generation disallowed by embedder/);
  assert.strictEqual(vm.runInContext('const p = WebAssembly.compileStreaming(); p.catch(() => {}); p instanceof Promise', context), true);
  console.log('ok');
})();
