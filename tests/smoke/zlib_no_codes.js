// A block that says that none of its code lengths is used: zlib reads on, one bit for each, and tells what is wrong after them.
'use strict';
const zlib = require('node:zlib');
for (const [name, ...bytes] of [
  ['no code lengths, all there', 4, 0, 0, ...Array(60).fill(0)], ['no code lengths, cut off', 4, 0, 0, 0, 0, 0], ['only one code length', 4, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0], ['too many codes', 4, 0, 0xfe, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
]) {
  try { console.log(name, zlib.inflateRawSync(Buffer.from(bytes)).length); } catch (e) { console.log(name, e.code, e.message); }
  const z = zlib.createInflateRaw(), took = [];
  z.on('error', (e) => console.log(name, 'in pieces', took.join(' '), e.code, e.message));
  z._handle.onerror = (message, errno, code) => { took.push(message, errno, code); };
  const out = Buffer.alloc(10);
  for (const b of bytes) { z._handle.writeSync(0, Buffer.from([b]), 0, 1, out, 0, 10); took.push(z._writeState[1]); if (took.length > 70 || typeof took.at(-2) === 'string') break; }
  console.log(name, 'in pieces', took.join(' '));
}
