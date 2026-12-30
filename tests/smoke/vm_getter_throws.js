// A getter of the object behind a vm context that throws: read as a global, the name counts as one that is not there, as in Node.
'use strict';
const vm = require('node:vm');
const show = (n, f) => { let r; try { r = f(); } catch (e) { r = `throws ${e}`; } console.log(n, String(r)); };
let reads = 0;
const box = { get thr() { reads++; throw new Error('read'); }, set thr(v) { throw new Error(`write ${v}`); }, get fine() { return 5; } };
class Up { get up() { reads++; throw new Error('up'); } }
const below = Object.assign(new Up(), { own: 1 });
vm.createContext(box); vm.createContext(below);
const g = vm.runInContext('this', box), g2 = vm.runInContext('this', below);
for (const [name, f] of Object.entries({
  'global.thr': () => g.thr, 'bare': () => vm.runInContext('thr', box), 'this.thr': () => vm.runInContext('this.thr', box), 'typeof': () => vm.runInContext('typeof thr', box),
  'caught inside': () => vm.runInContext('try { thr; 1 } catch (e) { "caught " + e }', box), 'Reflect.get': () => Reflect.get(g, 'thr'), 'the object itself': () => box.thr,
  'write': () => { g.thr = 1; }, 'write bare': () => vm.runInContext('thr = 2', box), 'in': () => 'thr' in g, 'inherited': () => g2.up, 'inherited, bare': () => vm.runInContext('up', below),
  'descriptor': () => Object.getOwnPropertyDescriptor(g, 'thr').get.call(g), 'values': () => Object.values(g).join(), 'entries': () => JSON.stringify(Object.entries(g)), 'spread': () => Object.keys({ ...g }).join(),
  'hot': () => vm.runInContext('let n = 0; for (let i = 0; i < 3000; i++) { if (typeof thr === "undefined" && this.thr === undefined && fine === 5) n++; } n', box),
})) { reads = 0; show(name, f); if (reads !== 1) console.log('  reads', reads); }
const proxy = vm.createContext(new Proxy({ a: 1 }, { get(t, k) { if (k === 'boom') throw new Error('trap'); return t[k]; }, has: (t, k) => k === 'boom' || k in t }));
show('proxy', () => vm.runInContext('boom', proxy)); show('proxy, this', () => vm.runInContext('this.boom', proxy));
