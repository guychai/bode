'use strict';
// getThis() and getFunction() of call sites: what sloppy code was called with, and nothing of strict code or of what called that.
const vm = require('vm');
const sloppy = new Function('sites', `
  globalThis.probe = function probe() { return sites(); };
  const o = {
    arrow() { return (() => probe())(); }, evaluated() { return eval('probe()'); }, indirect() { return (0, eval)('probe()'); }, mapped() { return [1].map(function each() { return probe(); }, o)[0]; },
    async later() { await 1; return probe(); }, made() { return new (function Made() { this.v = probe(); })().v; }, 'nested eval'() { return eval('(() => probe())()'); },
  };
  return o;`);
function sites() {
  const { prepareStackTrace } = Error;
  Error.prepareStackTrace = (err, list) => list;
  const list = new Error().stack;
  Error.prepareStackTrace = prepareStackTrace;
  return list;
}
const looser = (0, eval)(`(${sites})`); // a strict function on top would hide all
const o = sloppy(looser), context = vm.createContext({ probe: globalThis.probe });
const inside = vm.runInContext('globalThis', context);
const nameOf = (v) => (v === globalThis ? 'global' : v === inside ? 'inside' : v === o ? 'o' : v === undefined ? 'undefined' : v?.constructor?.name);
const show = (name, list) => console.log(`${name}:`, list.slice(1, 5).map((s) => `${s.getFunctionName()} ${nameOf(s.getThis())} ${typeof s.getFunction()} ${s.isToplevel()}`).join(', '));

for (const name of Object.keys(o)) if (name !== 'later') show(name, o[name]());
show('vm', vm.runInThisContext('probe()'));
show('vm function', vm.runInThisContext('(function f() { return probe(); })()'));
show('context', vm.runInContext('(() => probe())()', context));
class C { m() { return globalThis.probe(); } }
show('strict', new C().m().slice(0, 3));
o.later().then((list) => show('later', list.slice(0, 2)));
