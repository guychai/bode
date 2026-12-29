// What messages say of `a?.b`: V8 has no text for it, but for what is called inside of it.
const assert = require('node:assert');
const o = { x: {} }, u = undefined;
const says = (f, message) => assert.throws(f, { name: 'TypeError', message });
says(() => (o?.x).y(), '(intermediate value).y is not a function');
says(() => o?.x.y(), 'o?.x.y is not a function');
says(() => (u?.x)(), '(intermediate value) is not a function');
says(() => new (o?.x)(), '(intermediate value) is not a constructor');
says(() => [...o?.x], '(intermediate value) is not iterable');
says(() => o[o?.x](), 'o[(intermediate value)] is not a function');
says(() => (typeof o?.x)(), '(typeof (intermediate value)) is not a function');
says(() => { for (const k of o?.x); }, 'object is not iterable (cannot read property Symbol(Symbol.iterator))');
says(() => { const [a] = u?.x; }, 'undefined is not iterable (cannot read property Symbol(Symbol.iterator))');
says(() => { const { a } = u?.x; }, "Cannot destructure property 'a' of '(intermediate value)' as it is undefined.");
says(() => { for (const k of o.x); }, 'o.x is not iterable');
console.log('ok');
