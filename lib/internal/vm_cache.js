'use strict';
// `cachedData` of scripts, functions and modules: their byte code (src/code_cache.blood). Where that cannot be kept, as something looks at all code (an
// inspector, coverage), the data only says which source it was made for.
function markOf(code) {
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
/** The data for `made`, a function, script or number of a module, that was compiled from `code`. */
function makeCachedData(made, code) {
  const packed = sys.packCode(made);
  return packed === undefined ? markOf(code) : Buffer.from(packed);
}
/** Whether what was just compiled from `code` used `data`. */
const tookCachedData = (data, code) => sys.codeState() > 0 || (data.byteLength === 24 && Buffer.from(data.buffer, data.byteOffset, 24).equals(markOf(code)));
module.exports = { makeCachedData, tookCachedData };
