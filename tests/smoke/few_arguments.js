// Built-in functions called with fewer arguments than they need, often enough for machine code.
const TypedArray = Object.getPrototypeOf(Uint8Array);
const from = { TypedArray, Object, Array, String, Number, BigInt, Symbol, Math, JSON, Reflect, Promise, Map, Set, WeakMap, WeakSet, WeakRef, Proxy, Date, RegExp, ArrayBuffer, DataView, Uint8Array, Float64Array, Iterator, Atomics, Buffer, Error };
const own = { String: "'abc'", Array: '[1, 2, 3]', Number: '(5)', Map: 'new Map([[1, 2]])', Set: 'new Set([1])', Uint8Array: 'new Uint8Array(4)', Date: 'new Date(0)', RegExp: '/a/', ArrayBuffer: 'new ArrayBuffer(8)', DataView: 'new DataView(new ArrayBuffer(8))', Buffer: "Buffer.from('ab')" };
let calls = 0;
const hot = (text) => {
  const f = new Function('from', `const r = (f) => { try { const v = f(); v?.catch?.(() => {}); return v; } catch (e) { return e; } }; const { ${Object.keys(from).join(', ')} } = from; let v; for (let i = 0; i < 400; i++) v = r(() => ${text}); return v;`);
  f(from); f(from); f(from); calls++;
};
const left = /^(Atomics\.(wait|waitAsync|pause)|Promise\..*|Buffer\.(allocUnsafe|poolSize).*)$/;
for (const [name, o] of Object.entries(from)) {
  for (const k of Object.getOwnPropertyNames(o)) {
    if (k === 'prototype' || typeof o[k] !== 'function' || left.test(`${name}.${k}`)) continue;
    hot(`${name}.${k}()`);
  }
  if (typeof o === 'function') { if (name !== 'Buffer') hot(`new ${name}()`); if (name !== 'Error' && name !== 'Buffer') hot(`${name}()`); }
  if (!own[name]) continue;
  const all = new Set(Object.getOwnPropertyNames(o.prototype));
  if (name === 'Uint8Array') for (const k of Object.getOwnPropertyNames(TypedArray.prototype)) all.add(k);
  for (const k of all) { const d = Object.getOwnPropertyDescriptor(o.prototype, k) ?? Object.getOwnPropertyDescriptor(TypedArray.prototype, k); if (typeof d.value === 'function' && k !== 'constructor' && !/ocale|^inspect$/.test(k)) hot(`${own[name]}.${k}()`); }
}
console.log(calls > 450 ? 'ok' : calls);
