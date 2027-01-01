// What nobody asked for yet, where others look: sloppy functions, generators, heap snapshots, clones, contexts that are gone, and startup snapshots.
const vm = require('vm'), v8 = require('v8'), util = require('util'), fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const say = (...a) => console.log(a.map(x => typeof x === 'string' ? x : util.inspect(x)).join(' '));
const flags = d => d && [d.writable, d.enumerable, d.configurable, 'get' in d, typeof d.value].join();
const kinds = {
    sloppy: () => function (a) { return a; }, strict: () => function (a) { 'use strict'; return a; }, arrow: () => () => 1, method: () => ({ m() { } }).m, async: () => async function () { },
    generator: () => function* () { yield 1; }, asyncGenerator: () => async function* () { }, class: () => class { static x = 1; }, derived: () => class extends Array { }, getter: () => Object.getOwnPropertyDescriptor({ get g() { return 1; } }, 'g').get,
    Function: () => Function('a', 'return a'), bound: () => (function () { }).bind(1), builtin: () => Map, method2: () => [].map,
};
for (const [name, make] of Object.entries(kinds)) {
    const first = Object.getOwnPropertyNames(make()).join(), keys = Reflect.ownKeys(make()).map(String).join();
    const d = Object.getOwnPropertyDescriptors(make()), one = flags(Object.getOwnPropertyDescriptor(make(), 'prototype'));
    const p = name === 'builtin' ? undefined : make().prototype;
    say(name, first, keys === first, Object.keys(d).join(), String(one), p === undefined ? 'none' : Object.getOwnPropertyNames(p).join() + '|' + (Object.getPrototypeOf(p) === Object.prototype));
}
// the first look comes after a change
for (const how of ['freeze', 'seal', 'preventExtensions']) {
    const f = kinds.sloppy(), g = kinds.generator(); Object[how](f); Object[how](g);
    say(how, flags(Object.getOwnPropertyDescriptor(f, 'prototype')), f.prototype.constructor === f, flags(Object.getOwnPropertyDescriptor(g, 'prototype')), Object.isExtensible(f), Object.isExtensible(f.prototype));
    const h = kinds.sloppy(); Object[how](h); const before = h.prototype; h.prototype = { other: 1 }; say(h.prototype === before, new h() instanceof h);
}
{
    const f = kinds.sloppy(); Object.setPrototypeOf(f, { up: 1 }); say(f.up, f.prototype.constructor === f, Object.getPrototypeOf(f.prototype) === Object.prototype);
    const g = kinds.sloppy(); Object.setPrototypeOf(g, null); say(g.prototype.constructor === g, Object.hasOwn(g, 'prototype'));
    try { structuredClone(kinds.sloppy()); } catch (e) { say(e.name, e.message.replace(/function[^]*}/, 'function')); }
    try { structuredClone({ a: kinds.strict() }); } catch (e) { say(e.name); }
    say(JSON.stringify([kinds.sloppy()]), JSON.stringify({ a: kinds.sloppy() }), util.isDeepStrictEqual(kinds.sloppy(), kinds.sloppy()));
    const same = kinds.sloppy(); say(util.isDeepStrictEqual(same, same), util.inspect(kinds.sloppy()), util.inspect(Object.assign(kinds.sloppy(), { a: 1 })));
}
// functions of a context that nobody holds any more
{
    const left = []; for (let i = 0; i < 30; i++) left.push(vm.runInNewContext('const here = Object.prototype; [function f() { return here; }, class A { }, function n() { }]'));
    if (global.gc) gc(); for (let i = 0; i < 20000; i++) ({ i });
    say(left.every(([f, A, n]) => Object.getPrototypeOf(new n()) === n.prototype && n.prototype.constructor === n && Object.getPrototypeOf(f.prototype) === f() && Object.getPrototypeOf(f.prototype) !== Object.prototype && f.prototype.constructor === f && Object.getPrototypeOf(A.prototype) === f()));
    const made = left.map(([f]) => Reflect.construct(Date, [0], f)); say(made.every((d, i) => Object.getPrototypeOf(d) === left[i][0].prototype && util.types.isDate(d)));
}
// a heap snapshot neither fails nor makes it
{
    const kept = [kinds.sloppy(), kinds.strict()]; globalThis.keptHere = kept;
    let text = ''; v8.getHeapSnapshot().setEncoding('utf8').on('data', (s) => { text += s; }).on('end', () => {
        const s = JSON.parse(text); say(s.nodes.length > 1000, s.strings.length > 100, kept.every((f) => f.prototype.constructor === f));
        // a program that goes on from a snapshot, with functions that were asked before and others that were not
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unmade-')), entry = path.join(dir, 'e.js'), blob = path.join(dir, 'b.blob');
        fs.writeFileSync(entry, `const v8 = require('v8'); function asked() { } asked.prototype.a = 1; function not() { } const gen = function* () { }; const list = Array.from({ length: 50 }, (_, i) => function () { return i; });
      v8.startupSnapshot.setDeserializeMainFunction(() => { console.log(new asked().a, not.prototype.constructor === not, new not() instanceof not, Object.getOwnPropertyNames(not).join(), Object.getOwnPropertyNames(gen.prototype).length, list.every((f, i) => f.prototype.constructor === f && f() === i && Object.getPrototypeOf(f.prototype) === Object.prototype)); });`);
        const a = spawnSync(process.execPath, ['--snapshot-blob', blob, '--build-snapshot', entry], { encoding: 'utf8' }), b = spawnSync(process.execPath, ['--snapshot-blob', blob, 'x'], { encoding: 'utf8' });
        say(a.status, b.status, b.stdout.trim()); fs.rmSync(dir, { recursive: true });
    });
}
