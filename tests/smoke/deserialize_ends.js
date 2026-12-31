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

// Each tag there may be, before bytes that mean something in turn: what it takes from them before it is refused, or what it gives.
for (let tag = 0; tag < 256; tag++) {
  const d = new v8.Deserializer(Buffer.from([0xff, 0x0f, tag, 1, 0x5f, 2, 0x5f, 3, 0x5f, 4, 0x5f, 5, 0x5f, 6, 0x5f, 7, 0x5f, 8, 0x5f, 9, 0x5f, 10]));
  d.readHeader();
  let first;
  try { first = typeof d.readValue(); } catch (e) { first = e.message; }
  let at;
  try { at = d.readUint32(); } catch (e) { at = e.message; }
  if (first !== 'Unable to deserialize cloned data.' || at !== 1) console.log(tag.toString(16), String.fromCharCode(tag), first, at);
}

// Views on buffers that can grow, with and without the flags that came with version 14, which some data of version 13 have as well.
const buffer = '7e081000000000000000', views = ['56570008', '5657000800', '5657000802', '5657000003', '5657000003ff', '5657000802ff', '5657000001', '5657000004', '5657'];
for (const version of ['0d', '0e', '0f']) {
  for (const made of [buffer + '0000', '4208' + '0000000000000000']) {
    for (const view of views) {
      const d = new v8.Deserializer(Buffer.from(`ff${version}${made}${view}`, 'hex'));
      d.readHeader();
      let first, at;
      try { const v = d.readValue(); first = `${v.constructor.name} ${v.length} ${v.byteLength}`; } catch (e) { first = e.message; }
      try { at = d.readRawBytes(1)[0]; } catch (e) { at = e.message; }
      console.log(version, made.slice(0, 2), view, first, at);
    }
  }
}
