'use strict';
// The records of a ZIP archive (PKWARE's APPNOTE.TXT, section 4): reading and checking them, and building them.
const { codes: { ERR_INVALID_ARG_VALUE, ERR_ZIP_ENTRY_TOO_LARGE, ERR_ZIP_INVALID_ARCHIVE, ERR_ZIP_UNSUPPORTED_FEATURE } } = require('internal/errors');
const { isUtf8 } = require('buffer');

const LOCAL = 0x04034b50, DESCRIPTOR = 0x08074b50, CENTRAL = 0x02014b50, END = 0x06054b50, END64 = 0x06064b50, LOCATOR64 = 0x07064b50;
const kMax16 = 0xffff, kMax32 = 0xffffffff; // in a field: the value is in the Zip64 record
const kEncrypted = 1, kDescriptor = 8, kUtf8 = 0x800; // flags
const kStore = 0, kDeflate = 8, kZstd = 93; // methods
const kUnix = 3; // the system in "version made by" whose attributes hold a file mode
const kZip64 = 1, kNtfs = 0x000a, kExtendedTime = 0x5455, kUnixOld = 0x5855, kUnicodePath = 0x7075; // extra fields
// The end of an archive that is searched for its last record: the longest comment, the Zip64 records and some room.
const kTail = 22 + kMax16 + 20 + 56 + 4096;
const kEmpty = Buffer.alloc(0);

const bad = (message) => new ERR_ZIP_INVALID_ARCHIVE(message);
const manyDisks = () => new ERR_ZIP_UNSUPPORTED_FEATURE('multi-disk archives are not supported');
function checkRange(b, at, length, what) { if (!(at >= 0 && at + length <= b.length)) throw bad(`${what} is out of bounds`); }
function read64(b, at) {
  if (at + 8 > b.length) throw bad('64-bit field is out of bounds');
  const value = b.readBigUInt64LE(at);
  if (value > 9007199254740991n) throw bad('64-bit field exceeds the safe integer range');
  return Number(value);
}
/** Little-endian fields after each other; the digits of `widths` are their sizes in bytes. */
function pack(widths, ...values) {
  let size = 0, at = 0;
  for (let i = 0; i < widths.length; i++) size += +widths[i];
  const b = Buffer.allocUnsafe(size);
  for (let i = 0; i < widths.length; i++) {
    const w = +widths[i];
    if (w === 8) b.writeBigUInt64LE(BigInt(values[i]), at); else if (w === 4) b.writeUInt32LE(values[i], at); else b.writeUInt16LE(values[i], at);
    at += w;
  }
  return b;
}

// ---- extra fields

/** [id, start, end] of each; hostile ones have 16,000 of them, so nothing is made for those that nobody wants. */
function* extraFields(extra) {
  for (let at = 0; at + 4 <= extra.length;) {
    const id = extra.readUInt16LE(at), end = at + 4 + extra.readUInt16LE(at + 2);
    if (end > extra.length) return;
    yield [id, at, end];
    at = end;
  }
}
const kWide = [['size', 0, 8, kMax32], ['compressedSize', 8, 8, kMax32], ['offset', 16, 8, kMax32], ['disk', 24, 4, kMax16]];
/** Replaces the fields of a header that say so by those of the Zip64 extra field. */
function widen(header, extra) {
  const wanted = kWide.filter(([key, , , none]) => header[key] === none);
  if (wanted.length === 0) return header;
  for (let at = 0; at + 4 <= extra.length;) {
    const id = extra.readUInt16LE(at), size = extra.readUInt16LE(at + 2), body = at + 4;
    if (body + size > extra.length) throw bad('extra field is malformed');
    if (id === kZip64) {
      // only what is wanted should be there, but some programs write all of it
      const packed = size === wanted.reduce((sum, [, , width]) => sum + width, 0);
      let next = body;
      for (const [key, place, width] of wanted) {
        const from = packed ? next : body + place;
        if (from + width > body + size) throw bad('the Zip64 extended information extra field is truncated');
        header[key] = width === 8 ? read64(extra, from) : extra.readUInt32LE(from);
        next += width;
      }
      return header;
    }
    at = body + size;
  }
  throw bad('a field is 0xFFFFFFFF but the Zip64 extended information extra field is missing');
}
const withoutZip64 = (extra) => Buffer.concat(Array.from(extraFields(extra)).filter(([id]) => id !== kZip64).map(([, at, end]) => extra.subarray(at, end)));

/** The modification time in extra fields, which is finer than that of the header; null without one. */
function extraTime(...extras) {
  let ntfs = null, extended = null, old = null;
  for (const extra of extras) {
    if (!extra?.length) continue;
    for (const { 0: id, 1: start, 2: end } of extraFields(extra)) {
      if (id !== kNtfs && id !== kExtendedTime && id !== kUnixOld) continue;
      const body = extra.subarray(start + 4, end);
      if (id === kNtfs && ntfs === null) {
        for (let at = 4; at + 4 <= body.length;) {
          const tag = body.readUInt16LE(at), size = body.readUInt16LE(at + 2);
          if (at + 4 + size > body.length) break;
          // units of 100 ns since 1601
          if (tag === 1 && size >= 8) ntfs = new Date(Number(body.readBigUInt64LE(at + 4) / 10000n) - 11644473600000);
          at += 4 + size;
        }
      } else if (id === kExtendedTime && body.length >= 5 && body[0] & 1) extended ??= new Date(body.readInt32LE(1) * 1000);
      else if (id === kUnixOld && body.length >= 8) old ??= new Date(body.readInt32LE(4) * 1000);
    }
  }
  return ntfs ?? extended ?? old;
}

// ---- dates and names

const fromDosTime = (time, date) => new Date((date >>> 9) + 1980, (date >>> 5 & 15 || 1) - 1, date & 31 || 1, time >>> 11, time >>> 5 & 63, (time & 31) * 2);
/** [time, date], clamped to the years 1980 to 2107. */
function toDosTime(value) {
  const year = value.getFullYear();
  if (Number.isNaN(year)) throw new ERR_INVALID_ARG_VALUE('modified', value, 'must be a valid Date');
  if (year < 1980) return [0, 1 << 5 | 1];
  if (year > 2107) return [23 << 11 | 59 << 5 | 29, 127 << 9 | 12 << 5 | 31];
  return [value.getHours() << 11 | value.getMinutes() << 5 | value.getSeconds() >>> 1, (year - 1980) << 9 | (value.getMonth() + 1) << 5 | value.getDate()];
}

const kCp437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
/** Without the UTF-8 flag the standard says code page 437, but many programs write UTF-8 and do not tell. */
function decodeText(bytes, flags) {
  if (flags & kUtf8 || isUtf8(bytes)) return bytes.toString('utf8');
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i] < 128 ? String.fromCharCode(bytes[i]) : kCp437[bytes[i] - 128];
  return out;
}
function decodeName({ nameBytes, flags, extra }) {
  let sum = -1;
  for (const { 0: id, 1: at, 2: end } of extraFields(extra)) {
    if (id !== kUnicodePath || end - at < 9 || extra[at + 4] !== 1) continue;
    // valid only while it belongs to the name beside it
    if (sum < 0) sum = sys.crc32(nameBytes, 0);
    if (extra.readUInt32LE(at + 5) === sum) return extra.toString('utf8', at + 9, end);
  }
  return decodeText(nameBytes, flags);
}

// ---- reading

function readCentral(b, at) {
  checkRange(b, at, 46, 'central directory header');
  if (b.readUInt32LE(at) !== CENTRAL) throw bad('central directory header signature is invalid');
  const name = at + 46, extra = name + b.readUInt16LE(at + 28), comment = extra + b.readUInt16LE(at + 30), end = comment + b.readUInt16LE(at + 32);
  if (end > b.length) throw bad('central directory header is truncated');
  return widen({
    end, madeBy: b[at + 5], flags: b.readUInt16LE(at + 8), method: b.readUInt16LE(at + 10),
    time: b.readUInt16LE(at + 12), date: b.readUInt16LE(at + 14), crc32: b.readUInt32LE(at + 16),
    compressedSize: b.readUInt32LE(at + 20), size: b.readUInt32LE(at + 24),
    disk: b.readUInt16LE(at + 34), internal: b.readUInt16LE(at + 36), external: b.readUInt32LE(at + 38), offset: b.readUInt32LE(at + 42),
    nameBytes: b.subarray(name, extra), extra: b.subarray(extra, comment), commentBytes: b.subarray(comment, end),
  }, b.subarray(extra, comment));
}
const localLength = (b, at) => 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
/** The local header, which has to agree with the one in the central directory, if that is given. */
function readLocal(b, at, central) {
  checkRange(b, at, 30, 'local file header');
  if (b.readUInt32LE(at) !== LOCAL) throw bad('local file header signature is invalid');
  const end = at + localLength(b, at);
  if (end > b.length) throw bad('local file header is truncated');
  const extra = b.subarray(at + 30 + b.readUInt16LE(at + 26), end);
  const local = { end, flags: b.readUInt16LE(at + 6), method: b.readUInt16LE(at + 8), crc32: b.readUInt32LE(at + 14), compressedSize: b.readUInt32LE(at + 18), size: b.readUInt32LE(at + 22), extra };
  widen(local, extra);
  if (central === null) return local;
  if (local.method !== central.method) throw bad('local and central compression methods disagree');
  if ((local.flags ^ central.flags) & kEncrypted) throw bad('local and central encryption flags disagree');
  // a writer that did not know them yet leaves zeros and puts them after the content
  if (local.flags & kDescriptor && local.crc32 === 0 && local.compressedSize === 0 && local.size === 0) return local;
  if (local.crc32 !== central.crc32 || local.compressedSize !== central.compressedSize || local.size !== central.size) throw bad('local and central header crc-32 or sizes disagree');
  return local;
}

const readEnd = (b, at) => ({
  disk: b.readUInt16LE(at + 4), directoryDisk: b.readUInt16LE(at + 6), diskCount: b.readUInt16LE(at + 8), count: b.readUInt16LE(at + 10),
  size: b.readUInt32LE(at + 12), offset: b.readUInt32LE(at + 16),
});
const wantsZip64 = (e) => e.disk === kMax16 || e.directoryDisk === kMax16 || e.diskCount === kMax16 || e.count === kMax16 || e.size === kMax32 || e.offset === kMax32;
const hasLocator = (b, at) => at >= 20 && b.readUInt32LE(at - 20) === LOCATOR64;
/** Whether the record at `at` can be the last one of an archive, and not bytes in a comment that look like it. */
function isPlausibleEnd(b, at, floor) {
  const e = readEnd(b, at);
  if (wantsZip64(e)) return hasLocator(b, at);
  if (hasLocator(b, at)) return true;
  if (e.disk !== 0 || e.directoryDisk !== 0 || e.diskCount !== e.count || e.count * 46 > e.size) return false;
  const start = at - e.size;
  if (start < floor) return true;
  return e.count === 0 ? e.size === 0 : b.readUInt32LE(start) === CENTRAL;
}
/**
 * Finds the central directory from the end of an archive: `b` is its last part, which starts at `base`. The
 * answer may be { needFrom }: the Zip64 record is further ahead, and `b` has to start there.
 */
function findEnd(b, base = 0) {
  if (b.length < 22) throw bad('no end of central directory record found');
  const floor = Math.max(0, b.length - kTail);
  let at = -1, any = -1, exact = -1;
  for (let i = b.length - 22; i >= floor; i--) {
    if (b[i] !== 0x50 || b.readUInt32LE(i) !== END) continue;
    const end = i + 22 + b.readUInt16LE(i + 20);
    if (end > b.length) continue;
    if (any < 0) any = i;
    if (end === b.length && exact < 0) exact = i;
    if (!isPlausibleEnd(b, i, floor)) continue;
    if (at >= 0) throw bad('ambiguous end of central directory records');
    at = i;
  }
  if (at < 0) at = exact >= 0 ? exact : any;
  if (at < 0) throw bad('no end of central directory record found');
  const comment = b.subarray(at + 22, at + 22 + b.readUInt16LE(at + 20));
  let e = readEnd(b, at), last = at;
  if (hasLocator(b, at)) {
    const locator = at - 20, told = b.readBigUInt64LE(locator + 8);
    let record = told <= 9007199254740991n ? Number(told) - base : -1;
    if (!(record >= 0 && record + 56 <= locator && b.readUInt32LE(record) === END64)) {
      // something was put before the archive: the record ends where the locator starts
      record = -1;
      for (let i = locator - 56; i >= Math.max(0, locator - 56 - kMax16); i--) {
        if (b[i] !== 0x50 || b.readUInt32LE(i) !== END64) continue;
        const size = b.readBigUInt64LE(i + 4);
        if (size >= 44n && i + 12 + Number(size) === locator) { record = i; break; }
      }
    }
    if (record < 0 && wantsZip64(e)) {
      if (told < BigInt(base) && base + locator - Number(told) <= 56 + 1024 * 1024) return { needFrom: Number(told) };
      throw bad('Zip64 end of central directory record not found');
    }
    if (record >= 0) {
      if (b.readUInt32LE(locator + 16) > 1 || b.readUInt32LE(locator + 4) !== 0) throw manyDisks();
      checkRange(b, record, 56, 'Zip64 end of central directory record');
      const wide = {
        disk: b.readUInt32LE(record + 16), directoryDisk: b.readUInt32LE(record + 20), diskCount: read64(b, record + 24), count: read64(b, record + 32),
        size: read64(b, record + 40), offset: read64(b, record + 48),
      };
      if (wide.disk !== 0 || wide.directoryDisk !== 0 || wide.diskCount !== wide.count) throw manyDisks();
      if ((e.count !== kMax16 && e.count !== wide.count) || (e.size !== kMax32 && e.size !== wide.size) || (e.offset !== kMax32 && e.offset !== wide.offset)) {
        throw bad('Zip64 and classic end-of-central-directory records disagree');
      }
      e = wide;
      last = record;
    }
  }
  if (e.disk !== 0 || e.directoryDisk !== 0 || e.diskCount !== e.count) throw manyDisks();
  // Offsets count from the start of the archive, which need not be that of the file.
  const prefix = base + last - (e.offset + e.size);
  if (prefix < 0) throw bad('central directory does not fit inside the archive');
  if ((e.count === 0 && e.size !== 0) || e.count * 46 > e.size) throw bad('central directory record count is inconsistent with its size');
  return { prefix, count: e.count, offset: e.offset + prefix, size: e.size, comment };
}
/** The headers of the central directory in `b` between `at` and `end`. */
function* readDirectory(b, at, end, count) {
  for (let i = 0; i < count; i++) {
    const header = readCentral(b, at);
    if (header.end > end) throw bad('central directory header is out of bounds');
    if (header.disk !== 0) throw manyDisks();
    yield header;
    at = header.end;
  }
  if (at !== end) throw bad('central directory record count is inconsistent with its size');
}
/** Members that share bytes make a small archive unpack to any size. `members` are [name, start, end]. */
function checkOverlap(members, limit) {
  members.sort((a, b) => a[1] - b[1]);
  for (let i = 0; i < members.length; i++) {
    if (members[i][2] > (members[i + 1]?.[1] ?? limit)) throw bad(`entry ${JSON.stringify(members[i][0])} overlaps the next entry or the central directory (possible zip bomb)`);
  }
}

// ---- building

const versionOf = (entry, wide) => Math.max(wide ? 45 : 20, entry.method === kZstd ? 63 : 0);
function extraOf(entry, wide) {
  const parts = [];
  if (wide.length > 0) parts.push(pack(`22${'8'.repeat(wide.length)}`, kZip64, 8 * wide.length, ...wide));
  if (entry.seconds !== null) {
    const time = Buffer.allocUnsafe(9);
    time.writeUInt16LE(kExtendedTime, 0); time.writeUInt16LE(5, 2); time[4] = 1; time.writeInt32LE(entry.seconds, 5);
    parts.push(time);
  }
  const extra = Buffer.concat([...parts, entry.extra]);
  if (extra.length > kMax16) throw new ERR_ZIP_ENTRY_TOO_LARGE('the entry extra fields must not exceed 65535 bytes');
  return extra;
}
function buildLocal(entry) {
  // A stream's sizes come after it, in 64 bits, which the header has to announce.
  const streams = (entry.flags & kDescriptor) !== 0, { size, compressedSize } = entry;
  const wide = streams || size >= kMax32 || compressedSize >= kMax32;
  const extra = extraOf(entry, !wide ? [] : streams ? [0, 0] : [size, compressedSize]);
  return Buffer.concat([pack('42222244422', LOCAL, versionOf(entry, wide), entry.flags, entry.method, ...toDosTime(entry.modified),
                             streams ? 0 : entry.crc32, wide ? kMax32 : compressedSize, wide ? kMax32 : size, entry.nameBytes.length, extra.length), entry.nameBytes, extra]);
}
function buildCentral(entry, offset) {
  const wide = [entry.size, entry.compressedSize, offset].filter((v) => v >= kMax32), extra = extraOf(entry, wide);
  const version = versionOf(entry, wide.length > 0 || (entry.flags & kDescriptor) !== 0);
  return Buffer.concat([pack('42222224442222244', CENTRAL, entry.madeBy << 8 | version, version, entry.flags, entry.method, ...toDosTime(entry.modified), entry.crc32,
                             Math.min(entry.compressedSize, kMax32), Math.min(entry.size, kMax32), entry.nameBytes.length, extra.length, entry.commentBytes.length,
                             0, entry.internal, entry.external, Math.min(offset, kMax32)), entry.nameBytes, extra, entry.commentBytes]);
}
const buildDescriptor = (entry) => pack('4488', DESCRIPTOR, entry.crc32, entry.compressedSize, entry.size);
function buildEnd(count, size, offset, comment) {
  const parts = [];
  if (count >= kMax16 || size >= kMax32 || offset >= kMax32) {
    parts.push(pack('4822448888', END64, 44, kUnix << 8 | 45, 45, 0, 0, count, count, size, offset), pack('4484', LOCATOR64, 0, offset + size, 1));
  }
  const n = Math.min(count, kMax16);
  parts.push(Buffer.concat([pack('42222442', END, 0, 0, n, n, Math.min(size, kMax32), Math.min(offset, kMax32), comment.length), comment]));
  return parts;
}

module.exports = {
  LOCAL, kMax16, kEncrypted, kDescriptor, kUtf8, kStore, kDeflate, kZstd, kUnix, kTail, kEmpty,
  bad, withoutZip64, extraTime, fromDosTime, decodeText, decodeName,
  readCentral, readLocal, localLength, findEnd, readDirectory, checkOverlap, buildLocal, buildCentral, buildDescriptor, buildEnd,
};
