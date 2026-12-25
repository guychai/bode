'use strict';
// V8 code cache stand-in: bode compiles fast enough not to need one, so "cached data" only
// identifies the source it was made for.
function makeCachedData(code) {
  let h1 = 0x811c9dc5, h2 = 0x1b873593;
  for (let i = 0; i < code.length; i++) {
    const c = code.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  const data = Buffer.alloc(24);
  data.write('bodecode', 'latin1');
  data.writeInt32LE(h1, 8);
  data.writeInt32LE(h2, 12);
  data.writeUInt32LE(code.length, 16);
  return data;
}
function acceptsCachedData(data, code) {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength).equals(makeCachedData(code));
}
module.exports = { makeCachedData, acceptsCachedData };
