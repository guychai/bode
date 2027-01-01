// Reads the data of ICU that lies in the binary of Node, for the tools that take tables from it (gen_words, gen_collation).
import fs from 'node:fs';

/** The binary, and where each file of ICU's data begins in it: { exe, table: Map name -> place }. */
export function icuData() {
  const exe = fs.readFileSync(process.execPath), major = process.versions.icu.split('.')[0], prefix = `icudt${major}l/`;
  for (let at = 0; (at = exe.indexOf('CmnD', at + 1)) > 0;) {
    const from = at - 12, head = exe.readUInt16LE(from);
    if (exe.readUInt16BE(from + 2) !== 0xda27 || exe[from + 8] !== 0) continue;
    const toc = from + head, n = exe.readUInt32LE(toc), text = (to) => exe.toString('latin1', to, exe.indexOf(0, to));
    if (n === 0 || n > 20000 || !text(toc + exe.readUInt32LE(toc + 4)).startsWith(prefix)) continue;
    return { exe, table: new Map(Array.from({ length: n }, (_, i) => [text(toc + exe.readUInt32LE(toc + 4 + i * 8)).slice(prefix.length), toc + exe.readUInt32LE(toc + 8 + i * 8)])) };
  }
  throw new Error(`no data of ICU ${major} in ${process.execPath}`);
}

/**
 * What a resource bundle (common/uresdata.h) at that place says, as objects, texts, lists and bytes; { alias } for a resource that is somewhere else.
 * Bundles of a folder may have keys and texts in common, which are in `pool`, the place of the folder's pool.res.
 */
export function bundle(exe, at, pool) {
  if (exe.toString('latin1', at + 12, at + 16) !== 'ResB') throw new Error('no resource bundle');
  const root = at + exe.readUInt16LE(at), word = (n) => exe.readUInt32LE(root + n * 4), units = root + word(2) * 4, uses = (word(1) & 0xff) > 5 ? word(6) : 0;
  const shared = (uses & 4) === 0 ? undefined : pool + exe.readUInt16LE(pool), sharedKeys = shared && shared + (1 + exe[shared + 4]) * 4, sharedUnits = shared && shared + exe.readUInt32LE(shared + 8) * 4;
  if ((uses & 4) !== 0 && (pool === undefined || (exe.readUInt32LE(shared + 24) & 2) === 0)) throw new Error('no pool for a resource bundle');
  const limit = (word(1) >>> 8) | ((uses & 0xf000) << 12), short = uses >>> 16, keysTop = word(2) > 1 + (word(1) & 0xff) ? word(2) * 4 : 0;
  const ascii = (at) => exe.toString('latin1', at, exe.indexOf(0, at)), key = (n) => ascii(n < keysTop ? root + n : sharedKeys + n - keysTop);
  const text = (n) => {
    let at = shared !== undefined && n < limit ? sharedUnits + n * 2 : units + (n - limit) * 2, length;
    const first = exe.readUInt16LE(at);
    if ((first & 0xfc00) !== 0xdc00) { for (length = 0; exe.readUInt16LE(at + length * 2) !== 0;) length++; } else if (first < 0xdfef) { length = first & 0x3ff; at += 2; } else if (first < 0xdfff) { length = ((first - 0xdfef) << 16) | exe.readUInt16LE(at + 2); at += 4; } else { length = exe.readUInt16LE(at + 2) * 0x10000 + exe.readUInt16LE(at + 4); at += 6; }
    return exe.toString('utf16le', at, at + length * 2);
  };
  const text16 = (n) => text(n < short ? n : n - short + limit);
  const read = (r) => {
    const kind = r >>> 28, n = r & 0xfffffff, at = (kind === 5 || kind === 9 ? units + n * 2 : root + n * 4), out = {};
    switch (kind) {
      case 0: return n === 0 ? '' : exe.toString('utf16le', at + 4, at + 4 + exe.readUInt32LE(at) * 2);
      case 1: return n === 0 ? Buffer.alloc(0) : exe.subarray(at + 4, at + 4 + exe.readUInt32LE(at));
      case 2: {
        const count = n === 0 ? 0 : exe.readUInt16LE(at), values = at + 2 * (count + 1 + ((count + 1) & 1));
        for (let i = 0; i < count; i++) out[key(exe.readUInt16LE(at + 2 + i * 2))] = read(exe.readUInt32LE(values + i * 4));
        return out;
      }
      case 3: return { alias: exe.toString('utf16le', at + 4, at + 4 + exe.readUInt32LE(at) * 2) };
      case 4: {
        const count = n === 0 ? 0 : exe.readUInt32LE(at);
        for (let i = 0; i < count; i++) { const k = exe.readInt32LE(at + 4 + i * 4); out[k >= 0 ? ascii(root + k) : ascii(sharedKeys + (k & 0x7fffffff))] = read(exe.readUInt32LE(at + 4 + (count + i) * 4)); }
        return out;
      }
      case 5: { const count = exe.readUInt16LE(at); for (let i = 0; i < count; i++) out[key(exe.readUInt16LE(at + 2 + i * 2))] = text16(exe.readUInt16LE(at + 2 + (count + i) * 2)); return out; }
      case 6: return text(n);
      case 7: return (n << 4) >> 4;
      case 8: return n === 0 ? [] : Array.from({ length: exe.readUInt32LE(at) }, (_, i) => read(exe.readUInt32LE(at + 4 + i * 4)));
      case 9: return Array.from({ length: exe.readUInt16LE(at) }, (_, i) => text16(exe.readUInt16LE(at + 2 + i * 2)));
      case 14: return Array.from({ length: exe.readUInt32LE(at) }, (_, i) => exe.readInt32LE(at + 4 + i * 4));
      default: throw new Error(`a resource of kind ${kind}`);
    }
  };
  return read(word(0));
}
