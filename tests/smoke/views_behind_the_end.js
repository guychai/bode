// Views of a buffer that shrank so much that nothing is left of them, given to all that reads or writes bytes. The expected texts, in views_behind_the_end.txt, are those of Node:
// `node tests/smoke/views_behind_the_end.js --write` writes them.
'use strict';
const fs = require('fs'), crypto = require('crypto'), zlib = require('zlib'), v8 = require('v8'), { isUtf8, isAscii } = require('buffer');
const lines = [];
const make = { bytes: (b) => new Uint8Array(b, 4), 'four bytes': (b) => new Uint8Array(b, 4, 4), 'from the start': (b) => new Uint8Array(b, 0, 8), halves: (b) => new Uint16Array(b, 4, 2) };
const own = (u) => Buffer.from(u.buffer, u.byteOffset, u.byteLength), hex = (b) => Buffer.from(b).toString('hex');
const USES = {
  encodeInto: (u) => JSON.stringify(new TextEncoder().encodeInto('ab', u)), decode: (u) => new TextDecoder().decode(u), hash: (u) => crypto.createHash('md5').update(u).digest('hex'), hmac: (u) => crypto.createHmac('md5', u).update(u).digest('hex'),
  oneHash: (u) => crypto.hash('md5', u), timingSafeEqual: (u) => crypto.timingSafeEqual(u, u), randomFillSync: (u) => crypto.randomFillSync(u).length, getRandomValues: (u) => crypto.getRandomValues(u).length, deflate: (u) => hex(zlib.deflateSync(u)), inflate: (u) => zlib.inflateSync(u).length,
  crc32: (u) => zlib.crc32(u), brotli: (u) => zlib.brotliCompressSync(u).length, key: (u) => crypto.createSecretKey(u).symmetricKeySize, cipher: (u) => { const c = crypto.createCipheriv('aes-128-ctr', Buffer.alloc(16), Buffer.alloc(16)); return hex(c.update(u)) + hex(c.final()); },
  pbkdf2: (u) => hex(crypto.pbkdf2Sync(u, u, 1, 8, 'md5')), isUtf8, isAscii, write: (u) => own(u).write('hello'), fill: (u) => own(u).fill('ab').length, copy: (u) => Buffer.from('zz').copy(u), concat: (u) => Buffer.concat([u, u]).length, equals: (u) => Buffer.from('a').equals(u), indexOf: (u) => own(u).indexOf('a'),
  writeFile: (u) => fs.writeSync(1, u), toHex: (u) => u.toHex(), toBase64: (u) => u.toBase64(), setFromHex: (u) => u.setFromHex('aa').read, setFromBase64: (u) => u.setFromBase64('aaaa').read, clone: (u) => structuredClone(u).length, serialize: (u) => { const s = new v8.Serializer(); s.writeValue(u); return hex(s.releaseBuffer()); },
  sort: (u) => u.sort().length, Atomics: (u) => Atomics.add(u, 0, 1), blob: (u) => new Blob([u]).size,
};
{
  for (const [kind, f] of Object.entries(make)) for (const [name, use] of Object.entries(USES)) {
    const b = new ArrayBuffer(8, { maxByteLength: 16 }), u = f(b);
    b.resize(2);
    let r;
    try { r = String(use(u)); } catch (e) { r = `${e.name}: ${e.message}`; }
    lines.push(`${name}, ${kind}: ${r}`);
  }
}
(() => {
  const file = __filename.replace(/js$/, 'txt');
  if (process.argv[2] === '--write') return fs.writeFileSync(file, lines.join('\n') + '\n');
  const want = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  for (let i = 0; i < Math.max(want.length, lines.length); i++) {
    if (lines[i] !== want[i]) { console.error(`${lines[i]}\n  expected: ${want[i]}`); process.exitCode = 1; }
  }
})();
