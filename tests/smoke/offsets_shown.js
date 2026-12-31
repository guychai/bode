// What the errors of typed arrays and DataViews say about offsets and lengths: typed arrays show the argument as it was given, DataViews the number made of it. Expected texts from Node.
const t = (f) => { try { const x = f(); console.log('ok', x.length ?? x.byteLength); } catch (e) { console.log(e.name + ': ' + e.message); } };
const b = new ArrayBuffer(8, { maxByteLength: 64 }), f = new ArrayBuffer(8);
const odd = [9.5, 9, 12.7, '9.5', '012', 100, -1, -1.5, 1.5, NaN, true, 1e21, { valueOf() { return 20.5; } }, null, 2 ** 53];
for (const x of odd) { t(() => new DataView(f, x)); t(() => new DataView(b, x)); t(() => new DataView(f, 1, x)); t(() => new Uint8Array(f, x)); t(() => new Uint16Array(f, x)); t(() => new Uint16Array(b, x)); t(() => new Uint8Array(f, 1, x)); t(() => new Uint16Array(f, 2, x)); t(() => new Uint16Array(b, 2, x)); }
b.resize(3); for (const x of odd) { t(() => new Uint16Array(b, x)); t(() => new Uint8Array(b, x)); t(() => new DataView(b, x)); }
