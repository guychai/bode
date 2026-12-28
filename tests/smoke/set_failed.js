// What an assignment says that fails because the object takes no more properties, while a prototype has one that could be written.
'use strict';
const said = (f) => { try { f(); return 'fine'; } catch (e) { return `${e.name}: ${e.message}`; } };
const over = (proto) => Object.preventExtensions(Object.create(proto));
const got = [said(() => { over(new Uint8Array(3))[0] = 1; }), said(() => { over(new Uint8Array(3))[7] = 1; }), said(() => { over({ a: 1 }).a = 2; }), said(() => { over([1])[0] = 2; }),
  said(() => { over(Object.freeze({ a: 1 })).a = 2; }), said(() => { Object.freeze({ a: 1 }).a = 2; }), said(() => { over({ get a() { return 1; } }).a = 2; })];
const want = ['TypeError: Cannot add property 0, object is not extensible', 'fine', 'TypeError: Cannot add property a, object is not extensible', 'TypeError: Cannot add property 0, object is not extensible',
  "TypeError: Cannot assign to read only property 'a' of object '#<Object>'", "TypeError: Cannot assign to read only property 'a' of object '#<Object>'", 'TypeError: Cannot set property a of #<Object> which has only a getter'];
for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) { console.error(`${i}: ${got[i]}\n   ${want[i]}`); process.exitCode = 1; }
