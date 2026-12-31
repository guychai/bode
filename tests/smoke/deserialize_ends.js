// Where a v8.Deserializer stands after a value that ends too early: what was not there was not read.
const v8 = require('v8');
const tries = { readUint32: [], readUint64: [], readDouble: [], readRawBytes: [1], readValue: [] };
for (const hex of ['ff0f2700', 'ff0f27', 'ff0f3b00', 'ff0f3b0000', 'ff0f6f00', 'ff0f6f0000', 'ff0f6f', 'ff0f4101', 'ff0f410100', 'ff0f61010000', 'ff0f2749020000', 'ff0f3b490200', 'ff0f6f49020000', 'ff0f6f220161000000', 'ff0f0000', 'ff0f', 'ff0f4900', 'ff0f49', 'ff0f2201', 'ff0f3b49024902000000']) {
  const line = [hex];
  for (const [name, args] of Object.entries(tries)) {
    const d = new v8.Deserializer(Buffer.concat([Buffer.from(hex, 'hex')]));
    d.readHeader();
    let first;
    try { first = typeof d.readValue(); } catch (e) { first = e.message; }
    try { line.push(`${first}: ${JSON.stringify(d[name](...args))}`); } catch (e) { line.push(`${first}: ${e.message}`); }
  }
  console.log(line.join(' | '));
}
