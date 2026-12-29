'use strict';
// What deflate gives, byte for byte, is that of Node's zlib: programs compare lengths, and hashes of archives. tools/zlibfuzz.mjs does this at large.
const assert = require('assert'), zlib = require('zlib'), { createHash } = require('crypto');
const hash = (b) => `${b.length}:${createHash('sha1').update(b).digest('hex').slice(0, 10)}`;
let s = 1;
const next = (n) => { s = s * 48271 % 2147483647; return s % n; };
const words = Array.from({ length: 200 }, () => Array.from({ length: 1 + next(9) }, () => String.fromCharCode(97 + next(26))).join(''));
const text = Buffer.from(Array.from({ length: 12000 }, () => words[next(200)]).join(' ')), noise = Buffer.from(Array.from({ length: 70000 }, () => next(256)));
const got = [];
for (const data of [text, noise, Buffer.concat([text, noise, text])]) {
  for (let level = 0; level < 10; level++) got.push(hash(zlib.deflateRawSync(data, { level })));
  for (let strategy = 1; strategy < 5; strategy++) got.push(hash(zlib.deflateSync(data, { strategy, memLevel: 1 + strategy })));
  got.push(hash(zlib.deflateSync(data, { windowBits: 9, dictionary: text.subarray(0, 5000) })));
}
(async () => {
  const pieces = async (z, ...steps) => {
    const out = [];
    z.on('data', (b) => out.push(b));
    for (const [name, ...args] of steps) await new Promise((resolve) => { z[name](...args, resolve); });
    z.end();
    await new Promise((resolve) => { z.on('end', resolve); });
    return hash(Buffer.concat(out));
  };
  const { Z_FULL_FLUSH, Z_PARTIAL_FLUSH, Z_NO_FLUSH, Z_FIXED, Z_RLE } = zlib.constants, all = [['write', text], ['params', 0, 0], ['write', noise], ['flush', Z_FULL_FLUSH], ['params', 1, Z_FIXED], ['write', text], ['flush', Z_PARTIAL_FLUSH], ['params', 9, Z_RLE], ['write', text]];
  got.push(await pieces(new zlib.Deflate(), ...all));
  got.push(await pieces(new zlib.Gzip(), ...all)); // which stays at its level
  got.push(await pieces(new zlib.DeflateRaw({ level: 0, memLevel: 2 }), ['write', noise.subarray(0, 52330)], ['write', noise.subarray(0, 177)], ['flush', Z_NO_FLUSH], ['write', noise.subarray(0, 30352)]));
  assert.deepStrictEqual(got, [
    '72224:d5ed6ccdda', '23166:9499e40bec', '23175:edb2a36e01', '23077:9b1551b6cc', '22217:579bf74699', '21948:5a3e458de2', '21943:336645bef9',
    '21943:336645bef9', '21943:336645bef9', '21943:336645bef9', '23566:a5c0f59131', '44235:78f0c1fe0e', '42882:19ae5f0614', '26977:93cb756f97',
    '37600:5440180c20', '70010:2ebc1b44a3', '70025:80af5b66e4', '70025:80af5b66e4', '70025:80af5b66e4', '70025:80af5b66e4', '70025:80af5b66e4',
    '70025:80af5b66e4', '70025:80af5b66e4', '70025:80af5b66e4', '70025:80af5b66e4', '71381:61a28b59e3', '70691:7e975350c4', '70351:1568eb78ee',
    '70181:6df046b521', '70188:93d1bec514', '214458:dd89f6cab8', '118373:96f8fc9386', '118256:436bf899cf', '117772:3bd5eed93f', '116154:f8bb99af46',
    '115639:28a14c172c', '115634:2a4414b4cb', '115634:2a4414b4cb', '115634:2a4414b4cb', '115634:2a4414b4cb', '118558:cd1e7ae78d', '159292:a7bbaa979e',
    '156261:a94e730525', '124246:75f29a976a', '147667:04a2ac772f', '163826:8a6e190b37', '134970:998cf501de', '82909:306c4e270a',
  ]);
})();
