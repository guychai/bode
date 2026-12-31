'use strict';
// for…in over typed arrays, and what is asked of each index: also when the view changes under the loop.
const seen = (name, v) => console.log(name, v);
const walk = (a, f) => { const keys = []; for (const k in a) { keys.push(k); f?.(a, keys.length); } return keys; };
const own = (a) => { let n = 0; for (const k in a) if (Object.prototype.hasOwnProperty.call(a, k)) n++; return n; };
const names = (a) => { let s = ''; for (const k in a) { if (String(Number(k)) === k && k < a.length) s += a[k]; else s += `<${k}>`; } return s; };
const inside = (a) => { let n = 0; for (const k in a) if (k in a) n++; return n; };
const list = [new Uint8Array([1, 2, 3, 4]), new Float64Array([0.5, -0]), new BigInt64Array(3), new Uint8Array(0), new Uint8Array(new ArrayBuffer(8, { maxByteLength: 16 })), new Uint16Array(new ArrayBuffer(12), 4, 2)];
list[0].extra = 1; list[1][-1] = 5; list[1]['1.5'] = 6; list[1].foo = 7;
for (let i = 0; i < 400; i++) for (const a of list) { walk(a); own(a); names(a); inside(a); }
for (const a of list) seen(a.constructor.name, [walk(a).join(), own(a), names(a), inside(a)].join(' | '));
const long = new Uint8Array(3000).fill(1);
seen('long', [own(long), names(long).length, inside(long)].join());
const buffer = new ArrayBuffer(10, { maxByteLength: 20 }), tracking = new Uint8Array(buffer);
seen('shorter', walk(tracking, (a, n) => { if (n === 3) buffer.resize(5); }).join()); seen('own after', own(tracking));
seen('longer', walk(tracking, (a, n) => { if (n === 3) buffer.resize(12); }).join()); seen('own after', own(tracking));
const gone = new Uint8Array(6); seen('detached', walk(gone, (a, n) => { if (n === 2) structuredClone(0, { transfer: [a.buffer] }); }).join()); seen('own after', own(gone));
Object.prototype.shown = 1; seen('inherited', walk(new Uint8Array(2)).join()); delete Object.prototype.shown;
Uint8Array.prototype[1] = 1; seen('index above', walk(new Uint8Array(1)).join()); delete Uint8Array.prototype[1];
