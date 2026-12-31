// Functions that a client of the debugger makes with the variables of a paused frame, and that are called when the program has long gone on.
const { Session } = require('inspector');
const session = new Session();
session.connect();
let expressions = [];
session.on('Debugger.paused', ({ params: { callFrames: [{ callFrameId }] } }) => {
  for (const expression of expressions) session.post('Debugger.evaluateOnCallFrame', { callFrameId, expression }, (err, r) => { if (err || r.exceptionDetails) console.log(expression, err ?? r.exceptionDetails.exception.description); });
});
session.post('Debugger.enable');
const collect = () => { let list; for (let i = 0; i < 20; i++) list = Array.from({ length: 1e4 }, (_, k) => ({ k })); return list.length; };

function work(given) {
  let x = 42, shared = { s: 1 };
  const read = () => shared, change = (v) => { shared = v; };
  debugger;
  if (given === 'never') change();
  return { sum: x + given, read, change };
}
expressions = [
  'globalThis.local = () => [x, given]', 'globalThis.setLocal = (v) => { x = v; return x; }', 'globalThis.count = () => arguments.length',
  'globalThis.get = () => shared', 'globalThis.set = (v) => { shared = v; }', 'globalThis.late = () => { eval("var here = x"); return here; }',
];
const { sum, read, change } = work(1);
console.log(sum, local(), count(), get(), late());
console.log(setLocal(7), local());
change({ s: 2 });
console.log(get(), get() === read());
set({ s: 3 });
console.log(read(), get() === read());
collect();
console.log(get(), local());

// a later pause has other variables in the same places
function other(p) {
  const q = 'q', hold = () => p;
  debugger;
  return [p, q, hold()];
}
expressions = ['globalThis.seen = [local(), get()]', 'setLocal(8)', 'set("changed")', 'globalThis.third = () => [p, q]'];
console.log(other('p'), seen, third(), local(), read());

// without a debugger there is machine code
session.disconnect();
let total = 0;
for (let i = 0; i < 3e4; i++) { if (i % 1e4 === 0) set({ s: i }); total += read().s; }
console.log(total, get());
collect();
for (let i = 0; i < 2000; i++) set(i);
console.log(read(), local(), third());
