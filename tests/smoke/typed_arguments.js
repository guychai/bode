'use strict';
// Typed arrays as the list of arguments of `apply`, Reflect.apply and spreads: every kind, also of buffers that are gone or shorter, before and after the code is hot
const out = [];
const say = (name, ...v) => out.push(`${name}: ${v.map(String).join(' ')}`);
const safe = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
const hot = (f, ...a) => { const first = safe(() => f(...a)); let r; for (let i = 0; i < 2000; i++) r = safe(() => f(...a)); return first === r ? r : `${first} / ${r}`; };
const text = (list) => String.fromCharCode.apply(null, list), all = function () { return [].map.call(arguments, String).join(); };
const given = [72, 105, 33, 255, 65, 66.5, -1, 1e10];
for (const T of [Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, Float16Array]) {
  const a = T.from(given);
  say(T.name, [...hot(text, a)].map((c) => c.charCodeAt()).join(), hot((a) => all.apply(1, a), a), hot((a) => Reflect.apply(all, 1, a), a), hot((a) => Math.max.apply(Math, a), a), hot((a) => { const r = [1]; r.push.apply(r, a); return r.length; }, a), hot((a) => all(...a), a));
}
say('big', hot(text, new BigUint64Array([1n])), hot((a) => all.apply(1, a), new BigInt64Array([1n, -2n])));
say('parts', hot(text, new Uint8Array([1, 65, 66, 67, 1]).subarray(1, 4)), JSON.stringify(hot(text, new Uint8Array(0))), hot(text, Buffer.from('buffer')), hot(text, new Uint8Array(5000).fill(97)).length);

// buffers that are gone or shorter
{
  const f = (a) => String.fromCharCode.apply(null, a), b = new ArrayBuffer(8, { maxByteLength: 16 }), a = new Uint8Array(b), part = new Uint8Array(b, 2, 4);
  a.fill(65); part.fill(66);
  const r = [hot(f, a), hot(f, part)];
  b.resize(4);
  r.push(f(a), JSON.stringify(f(part)));
  b.resize(10);
  r.push(JSON.stringify(f(a)), JSON.stringify(f(part)));
  structuredClone(b, { transfer: [b] });
  say('buffers', ...r, JSON.stringify(f(a)), JSON.stringify(f(part)));
}

// what is called changes the array, or wants an object for each
{
  const a = new Uint8Array([1, 2, 3]);
  say('changed', hot(() => { a.set([1, 2, 3]); return (function (x, y, z) { a.fill(9); return [x, y, z, a[0]]; }).apply(null, a).join(); }));
  let n = 0;
  say('objects', hot((a, b) => String.fromCharCode(a, b, a, 'A', '66', null, undefined).length, { valueOf: () => { n++; return 65; } }, 66), n);
  say('wrong', hot(() => String.fromCharCode(65, Symbol('x'))), hot(() => String.fromCharCode.apply(null, 5)), hot(() => (void 0).apply(null, a)));
}
console.log(out.join('\n'));
