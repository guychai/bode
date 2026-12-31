// What reads and writes in a DataView has its whole name in a stack trace.
'use strict';
const view = new DataView(new ArrayBuffer(16));
const at = (f) => { try { f(); return 'no error'; } catch (e) { return e.stack.split('\n')[1].trim(); } };
const bad = { valueOf() { null.x; } };
const names = Object.getOwnPropertyNames(DataView.prototype).filter((k) => /^[gs]et/.test(k));
for (const k of names) console.log(k, at(() => view[k](100, k.includes('Big') ? 1n : 1)));
console.log(at(() => view.getInt8.call(5)));
console.log(at(() => (0, view.getInt8)(1)));
console.log(at(() => { const o = { __proto__: view, x: view.getInt8 }; o.x(1); }));
for (const k of ['byteLength', 'byteOffset', 'buffer']) console.log(k, at(() => Object.getOwnPropertyDescriptor(DataView.prototype, k).get.call(1)));
try { view.setFloat64(0, bad); } catch (e) { console.log(e.stack.split('\n').slice(1, 3).map((l) => l.trim().replace(/\(.*/, ''))); }
Error.prepareStackTrace = (e, sites) => [sites[0].getFunctionName(), sites[0].getMethodName(), sites[0].getTypeName(), String(sites[0])];
try { view.getInt8(100); } catch (e) { console.log(e.stack); }
