'use strict';
// The synchronous functions of zlib with the usual options, which make no stream: the same bytes, errors and events as with one
const zlib = require('node:zlib'), { createHash, } = require('node:crypto');
const names = ['deflate', 'gzip', 'deflateRaw', 'unzip', 'inflate', 'gunzip', 'inflateRaw', 'brotliDecompress'];
const sha = (b) => createHash('sha1').update(b).digest('hex').slice(0, 12);
const tried = (f) => { try { const r = f(); return `${r.length} ${sha(r)} ${Buffer.isBuffer(r)} ${r.constructor.name}`; } catch (e) { return `${e.name} ${e.code} ${e.errno} ${e.message}`; } };
let seed = 7;
const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16;
const inputs = [0, 1, 10, 100, 1000, 16383, 16384, 16385, 70000, 300000].flatMap((n) => {
  const words = Buffer.alloc(n), noise = Buffer.alloc(n);
  for (let i = 0; i < n; i++) { words[i] = 97 + random() % 3 * (i % 7); noise[i] = random(); }
  return [words, noise];
});
for (const b of inputs) {
  const out = [];
  for (const [pack, unpack] of [['deflate', 'inflate'], ['gzip', 'gunzip'], ['deflateRaw', 'inflateRaw']]) {
    const packed = zlib[`${pack}Sync`](b), streamed = zlib[`${pack}Sync`](b, {});
    out.push(packed.equals(streamed), zlib[`${unpack}Sync`](packed).equals(b), pack === 'deflateRaw' || zlib.unzipSync(packed).equals(b));
  }
  out.push(zlib.brotliDecompressSync(zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 3 } })).equals(b));
  console.log(b.length, out.join() === Array(10).fill(true).join());
}
// what is wrong with the input, or odd
const text = 'some text, some text, some text', gz = zlib.gzipSync(text), z = zlib.deflateSync(text), raw = zlib.deflateRawSync(text);
const spoilt = Buffer.from(z);
spoilt[spoilt.length - 1] ^= 1;
const odd = { empty: Buffer.alloc(0), text, half: gz.subarray(0, 20), gz, z, raw, spoilt, twice: Buffer.concat([gz, gz]), tail: Buffer.concat([z, Buffer.from('tail')]), zeros: Buffer.concat([gz, Buffer.alloc(5)]),
  words: new Uint16Array([30876, 0]), view: new DataView(gz.buffer, gz.byteOffset, gz.length), array: gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.length), number: 5, nothing: undefined, list: [1] };
for (const [what, b] of Object.entries(odd)) for (const name of names) console.log(what, name, name.startsWith('un') || name.startsWith('in') || name === 'gunzip' || name[0] === 'b' ? tried(() => zlib[`${name}Sync`](b)) : tried(() => zlib[`${name}Sync`](b)) === tried(() => zlib[`${name}Sync`](b, {})));
console.log(tried(() => zlib.gunzipSync(gz, { info: true }).buffer), tried(() => zlib.gunzipSync(gz, { maxOutputLength: 5 })), tried(() => zlib.gunzipSync(gz, null)));
// a stream is there for who watches
const seen = [], hook = require('node:async_hooks').createHook({ init(id, type) { if (type === 'ZLIB') seen.push(type); } }).enable();
zlib.gunzipSync(gz);
hook.disable();
zlib.gunzipSync(gz);
console.log(seen.length);
// a length that is not the true one, as an own property and by a class
const lying = Object.defineProperties(new Uint8Array(1).fill(0x41), { length: { value: 5000 }, byteLength: { value: 5000 } });
class Shorter extends Uint8Array { get byteLength() { return 3; } }
for (const name of names) console.log(name, tried(() => zlib[`${name}Sync`](lying)), tried(() => zlib[`${name}Sync`](new Shorter(gz))));
