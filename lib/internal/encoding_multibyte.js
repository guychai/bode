'use strict';
// Decoders of the East Asian encodings for TextDecoder. As in ICU, a pair of bytes without a meaning becomes one U+FFFD,
// and its second byte is read again when it cannot be a second byte.
const loaded = new Map();
function tableOf(name) {
  let t = loaded.get(name);
  if (t === undefined) {
    const [first, , others, packed, runs] = require('internal/encoding_cjk')[name];
    const bytes = require('zlib').inflateRawSync(Buffer.from(packed, 'base64'));
    const count = bytes.length / 2, units = new Uint16Array(count);
    for (let i = 0, unit = 0; i < count; i++) units[i] = unit = (unit + (bytes[i] << 8) + bytes[count + i]) & 0xffff;
    const single = Int32Array.from({ length: 256 }, (_, b) => (b < first ? b : -1)); // -1 is a lead byte
    for (let i = 0; i < others.length; i += 2) single[others[i]] = others[i + 1];
    // a byte that begins nothing is wrong by itself, without waiting for a second one
    for (let b = first; b < 256; b++) if (single[b] < 0 && !units.subarray((b - first) << 8, (b - first + 1) << 8).some((u) => u !== 0) && !(name === 'euc-jp' && b === 0x8f)) single[b] = -2;
    loaded.set(name, t = { first, single, units, runs });
  }
  return t;
}
/** Code point of a four-byte sequence of GB 18030, 0 for none. */
function fourBytes(runs, pointer) {
  let lo = 0, hi = runs.length / 2 - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (runs[mid * 2] <= pointer) lo = mid; else hi = mid - 1; }
  const code = runs[lo * 2 + 1];
  return code === 0 ? 0 : code + pointer - runs[lo * 2];
}
const BAD = 0xfffd;
// escape sequences of ISO 2022: only a few may be used, but the others are skipped as a whole
const knownEscape = /^(?:\$\([@A-EG-M]|\$\)[ACEG]|\$\*H|\$\+[I-M]|\$[@AB]|%\/[@AC-F]|%B|&@|\([@-K]|\(R|\.[AF]|O)/;
const partialEscape = /^(?:\$[()*+]?|%\/?|&|\(|\.)?$/;
const isDigit = (b) => b >= 0x30 && b <= 0x39;

class Decoder {
  constructor(name) {
    this.name = name;
    this.mode = 'B'; // of ISO-2022-JP: the last byte of the escape sequence in force
    this.empty = false; // whether nothing came since; two in a row are an error
  }
  /** What `bytes` mean, how many of them wait for more, and whether some were wrong. */
  decode(bytes, more) {
    const out = new Uint16Array(bytes.length * 2);
    const state = { bad: false, rest: 0 };
    const n = this.name === 'iso-2022-jp' ? this.#escaped(bytes, more, out, state) : this.#paired(bytes, more, out, state);
    if (!more) { this.mode = 'B'; this.empty = false; }
    return { text: sys.decode(new Uint8Array(out.buffer, 0, n * 2), 3, 0, n * 2), rest: state.rest, bad: state.bad };
  }
  #paired(bytes, more, out, state) {
    const { first, single, units, runs } = tableOf(this.name === 'gbk' ? 'gb18030' : this.name);
    const three = this.name === 'euc-jp' ? tableOf('jis0212') : undefined;
    const end = bytes.length;
    let i = 0, n = 0;
    const wrong = () => { state.bad = true; out[n++] = BAD; };
    while (i < end) {
      const a = bytes[i];
      if (single[a] >= 0) { out[n++] = single[a]; i++; continue; }
      if (single[a] === -2) { wrong(); i++; continue; }
      const row = (a - first) << 8;
      if (i + 1 === end) { if (more) state.rest = 1; else wrong(); break; }
      const b = bytes[i + 1];
      if (runs !== undefined && isDigit(b)) {
        if (i + 2 < end && (bytes[i + 2] < 0x81 || bytes[i + 2] > 0xfe)) { wrong(); i++; continue; }
        if (i + 3 < end && !isDigit(bytes[i + 3])) { wrong(); i++; continue; }
        if (i + 3 >= end) { if (more) state.rest = end - i; else wrong(); break; }
        const code = fourBytes(runs, (((a - 0x81) * 10 + b - 0x30) * 126 + bytes[i + 2] - 0x81) * 10 + bytes[i + 3] - 0x30);
        i += 4;
        if (code === 0) wrong();
        else if (code > 0xffff) { out[n++] = 0xd7c0 + (code >> 10); out[n++] = 0xdc00 | (code & 0x3ff); } else out[n++] = code;
        continue;
      }
      if (a === 0x8f && three !== undefined && b >= 0xa1 && b <= 0xfe) {
        if (i + 2 === end) { if (more) state.rest = 2; else wrong(); break; }
        const unit = three.units[((b - 0xa1) << 8) + bytes[i + 2]];
        if (unit === 0) { wrong(); i++; } else { if (unit === BAD) wrong(); else out[n++] = unit; i += 3; }
        continue;
      }
      const unit = units[row + b];
      if (unit === 0) { wrong(); i++; } else { if (unit === BAD) wrong(); else out[n++] = unit; i += 2; }
    }
    return n;
  }
  #escaped(bytes, more, out, state) {
    const { first, units } = tableOf('euc-jp');
    const end = bytes.length;
    let i = 0, n = 0;
    const wrong = () => { state.bad = true; out[n++] = BAD; };
    while (i < end) {
      const a = bytes[i];
      if (a === 0x1b) {
        const after = String.fromCharCode(...bytes.subarray(i + 1, i + 5));
        const known = knownEscape.exec(after);
        if (known === null) {
          if (partialEscape.test(after)) { if (more) state.rest = end - i; else wrong(); break; }
          this.empty = false;
          wrong();
          i++;
          continue;
        }
        const mode = { '(B': 'B', '(H': 'J', '(J': 'J', '(I': 'I', '$@': '$', '$B': '$' }[known[0]];
        if (mode === undefined || this.empty) wrong();
        this.empty = mode !== undefined && !this.empty;
        if (mode !== undefined) this.mode = mode;
        i += 1 + known[0].length;
        continue;
      }
      this.empty = false;
      if (a === 0x0a || a === 0x0d) { if (this.mode !== 'J') this.mode = 'B'; out[n++] = a; i++; continue; }
      if (a === 0x0e || a === 0x0f || (a >= 0x80 && this.mode !== '$')) { wrong(); i++; continue; }
      if (this.mode !== '$') {
        if (this.mode === 'I') { if (a >= 0x21 && a <= 0x5f) out[n++] = a + 0xff40; else wrong(); } else out[n++] = this.mode === 'J' && a === 0x5c ? 0xa5 : this.mode === 'J' && a === 0x7e ? 0x203e : a;
        i++;
        continue;
      }
      if (i + 1 === end) { if (more) state.rest = 1; else wrong(); break; }
      const b = bytes[i + 1], leads = a >= 0x21 && a <= 0x7e, follows = b >= 0x21 && b <= 0x7e;
      if (leads && follows) {
        const unit = units[((a + 128 - first) << 8) + b + 128];
        if (unit === 0 || unit === BAD) wrong(); else out[n++] = unit;
        i += 2;
        continue;
      }
      wrong();
      i += follows || b === 0x0e || b === 0x0f || b === 0x1b ? 1 : 2;
    }
    return n;
  }
}
module.exports = { Decoder };
