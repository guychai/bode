'use strict';
// What a debugger is told of values: accessors of the engine have their value, a Proxy is always an object, errors have the
// name that they give themselves; and where something was thrown, also within a text that is no script.
const inspector = require('inspector');
const session = new inspector.Session();
session.connect();
const post = (method, params) => new Promise((resolve) => session.post(method, params, (err, result) => resolve(err ? { error: err.message } : result)));
const short = (v) => v && [v.type, v.subtype, v.className, v.value ?? v.unserializableValue ?? v.description?.split('\n')[0]].map((x) => x ?? '').join(' ');

(async () => {
  for (const expression of ['new Proxy(() => {}, {})', 'new Proxy(class A {}, {})', '[new Proxy(() => {}, {})]', 'new SharedArrayBuffer(8)', '(class A { m() {} }).prototype', 'class B {} class C extends B {} class D extends C {} D.prototype',
    'Array.prototype', 'Uint8Array.prototype', 'RegExp.prototype', '(() => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; })()',
    'class Q extends Error {} new Q("m")', 'class R extends TypeError {} new R("m")', 'Object.assign(new Error("m"), { stack: "zz" })', 'new DOMException("a", "AbortError")', 'Object.setPrototypeOf(new Error("m"), {})']) {
    const { result } = await post('Runtime.evaluate', { expression, generatePreview: true });
    console.log(expression, '=>', short(result), '|', result.preview?.properties.filter((p) => p.name !== 'stack').map((p) => `${p.name}:${p.type}:${p.subtype ?? ''}:${p.value}`).join(' '));
  }
  for (const expression of ['({ a: 1n })', '[Symbol()]', '({ a: NaN, b: -0, c: undefined, d: () => {} })', '({ get x() { throw 1; } })', '({ p: new Proxy({ q: 1 }, {}) })']) console.log(expression, 'by value:', JSON.stringify(await post('Runtime.evaluate', { expression, returnByValue: true })));
  for (const expression of ['new Map([[1, 2]])', 'new Uint8Array(2)', '/a/v', 'new ArrayBuffer(8)', 'Object.create(new Map())', '({ get x() { return 1; } })', 'function f() {} f', 'Map']) {
    const { result: { objectId } } = await post('Runtime.evaluate', { expression });
    const { result } = await post('Runtime.getProperties', { objectId, accessorPropertiesOnly: true });
    console.log(expression, 'accessors:', result.map((p) => (p.value ? `${p.name}=${short(p.value)}` : `${p.name}:${p.get ? 'get' : ''}`)).join(', '));
  }
  const place = ({ exceptionDetails: d }) => (d ? `${d.text} ${d.lineNumber}:${d.columnNumber} ${d.scriptId === undefined ? 'no script' : 'script'}` : 'none');
  for (const expression of ['null.x', '\n  zz', '(() => {\n undefined.foo; })()', 'throw 1', '1 +', 'eval("\\nnull.y")']) console.log(JSON.stringify(expression), 'thrown at', place(await post('Runtime.evaluate', { expression })));
  for (const expression of ['JSON.parse("{")', 'JSON.parse("[1,\\n2,,]")', 'eval("1 +")']) console.log(JSON.stringify(expression), 'thrown at', place(await post('Runtime.evaluate', { expression })).replace(/ (no )?script$/, ''));
  console.log('rejected', place(await post('Runtime.evaluate', { expression: 'Promise.reject(new Error("r"))', awaitPromise: true })));
  await post('Runtime.enable');
  console.log('rejected', place(await post('Runtime.evaluate', { expression: 'Promise.reject(new Error("r"))', awaitPromise: true })));
  for (const expression of ['{ a: 1 }', '({ a: 1 })', 'throw { a: 1 }', '1 +', 'Promise.resolve(1)']) { const r = await post('Runtime.evaluate', { expression, replMode: true, awaitPromise: expression.startsWith('Promise') }); console.log(expression, 'in the console:', short(r.result), r.result.preview ? 'preview' : '', place(r)); }
})();
