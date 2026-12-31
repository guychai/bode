// Data whose header tells of a smaller window than it was packed with: matches may reach behind the window as far as the output of the same call does, and
// what is left of one in the next call no further than the window.
'use strict';
const zlib = require('zlib'), { createHash } = require('crypto');

let s = 11;
const below = (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; };
const claim = (packed, bits) => {
  const b = Buffer.from(packed), first = (bits - 8) << 4 | 8, dict = b[1] & 32;
  b[0] = first;
  b[1] = dict;
  b[1] |= (31 - (first * 256 + dict) % 31) % 31;
  return b;
};
const all = createHash('sha1');
let steps = 0, refused = 0, whole = 0;

for (let i = 0; i < 400; i++) {
  const w = 1 << (8 + below(3)), size = w + below(6 * w), bytes = Buffer.alloc(size), dictionary = below(3) ? undefined : Buffer.from(Array.from({ length: 50 + below(3 * w) }, () => below(256)));
  for (let at = 0; at < size;) {
    if (at > 40 && below(3) === 0) {
      const back = Math.min(at, w + below(w) - (w >> 1)), n = Math.min(size - at, 3 + below(below(2) ? 20 : 250));
      for (let k = 0; k < n; k++) bytes[at + k] = bytes[at + k - back];
      at += n;
    } else if (dictionary && below(4) === 0) at += dictionary.copy(bytes, at, below(dictionary.length), dictionary.length) && 1;
    else bytes[at++] = below(256);
  }
  const packed = claim(zlib.deflateSync(bytes, { dictionary, level: 1 + below(9) }), Math.log2(w));
  const z = new zlib.Inflate({ dictionary }), state = z._writeState, most = [9, 300, w, 4 * w][below(4)], told = [];
  let at = 0, error;
  z.on('error', () => {});
  z._handle.onerror = (message, errno, code) => { error = `${code} ${errno} ${message}`; };
  for (let k = 0; k < 3000; k++) {
    const room = 1 + below(most), out = Buffer.alloc(room), give = below(2) ? packed.length - at : Math.min(packed.length - at, below(500));
    z._handle.writeSync(0, packed, at, give, out, 0, room);
    steps++;
    if (error) { told.push(error); refused++; break; }
    at += give - state[1];
    told.push(`${at} ${state[0]} ${out.toString('latin1', 0, room - state[0])}`);
    if (at === packed.length && state[0] > 0) { whole++; break; }
  }
  all.update(told.join('\n'), 'latin1');
}
console.log(steps, 'steps,', refused, 'refused,', whole, 'whole', all.digest('hex'));
