// Every set of flags of a regular expression is the same in a copy, in a message and in bytes, which are those of Node.
'use strict';
const v8 = require('v8'), { MessageChannel, receiveMessageOnPort } = require('worker_threads');
const { port1, port2 } = new MessageChannel();
const sent = (v, list) => { port1.postMessage(v, list); return receiveMessageOnPort(port2).message; };
const letters = 'dgimsuvy';
// bytes as Node writes them: the bit of each letter
const bits = { d: 128, g: 1, i: 2, m: 4, s: 32, u: 16, v: 256, y: 8 };
const varint = (n) => (n < 128 ? [n] : [n & 127 | 128, n >> 7]);
let sets = 0, wrong = 0;
for (let n = 0; n < 256; n++) {
  const flags = [...letters].filter((_, k) => n >> k & 1).join('');
  if (flags.includes('u') && flags.includes('v')) continue; // these two exclude each other
  sets++;
  const r = new RegExp('a.(b)', flags), sum = [...flags].reduce((x, c) => x + bits[c], 0);
  const bytes = Buffer.from([255, 15, 0x52, 0x22, 5, ...Buffer.from('a.(b)'), ...varint(sum)]);
  const { port1: port, port2: other } = new MessageChannel();
  const copies = { clone: structuredClone(r), inside: structuredClone({ r }).r, transfer: structuredClone({ r, port }, { transfer: [port] }).r, message: sent([r])[0], bytes: v8.deserialize(v8.serialize(r)), node: v8.deserialize(bytes) };
  other.close();
  for (const [how, c] of Object.entries(copies)) {
    if (c.flags === flags && c.source === 'a.(b)' && c.dotAll === flags.includes('s') && c.hasIndices === flags.includes('d') && c.test('a\nb') === flags.includes('s')) continue;
    wrong++; console.log(`${how}: /${r.source}/${flags} became ${c}`);
  }
  if (!v8.serialize(r).equals(bytes)) { wrong++; console.log(`bytes of ${r}: ${v8.serialize(r).toString('hex')}, not ${bytes.toString('hex')}`); }
}
console.log(`${sets} sets of flags, ${wrong} wrong`);
console.log(v8.serialize(/a.(b)/dgimsuy).toString('hex'), v8.serialize(/a.(b)/dgimsvy).toString('hex'));
port1.close();
