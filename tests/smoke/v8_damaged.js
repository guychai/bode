'use strict';
// v8.Deserializer with damaged input: what it reads, and where it stands afterwards. Numbers have a most of bytes, but not near the end of the input; tags within errors and of views are such numbers too.
const v8 = require('v8');

const reader = (...bytes) => { const d = new v8.Deserializer(Buffer.from([0xff, 15, ...bytes])); d.readHeader(); return d; };
/** How many bytes are left. */
const left = (d) => { let n = 0; try { for (;;) { d.readRawBytes(1); n++; } } catch { return n; } };
const show = (name, d, read) => {
  let r;
  try { r = JSON.stringify(read(d), (k, v) => (v instanceof Error ? `${v.name}: ${v.message}` : v)); } catch (e) { r = `! ${e.message}`; }
  console.log(name, r, left(d));
};
for (const n of [0, 1, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13]) for (const tail of [[], [0], [5], [0x80, 0], [5, 5]]) for (const kind of ['readUint32', 'readUint64']) show(`${n} ${tail} ${kind}`, reader(...Array(n).fill(0xff), ...tail), (d) => d[kind]());
for (const kind of ['readDouble', 'readRawBytes']) show(kind, reader(1, 2, 3), (d) => d[kind](4));

const text = (s) => [0x22, s.length, ...Buffer.from(s)], message = [0x6d, ...text('no')], stack = [0x73, ...text('Error: no\n at x')], rest = Array(8).fill(0xff);
const errors = {
  'whole': [...message, ...stack, 0x2e], 'no end': [...message, ...stack], 'another tag': [...message, ...stack, 0x41], 'EvalError': [0x45, ...message, ...stack, 0x2e], 'of no kind': [0x78, ...message, 0x2e], 'stack first': [...stack, ...message, 0x2e],
  'two messages': [...message, ...message, 0x2e], 'a number as message': [0x6d, 0x49, 2, 0x2e], 'an object as message': [0x6d, 0x6f, 0x7b, 0, 0x2e], 'message cut off': [0x6d, 0x22, 99, 65], 'a cause': [...message, 0x63, 0x49, 4, 0x2e], 'a bad cause': [...message, 0x63, 0xee, 0x2e],
  'two ends': [0x2e, 0x2e], 'two kinds': [0x45, 0x52, 0x2e], 'nothing': [], 'a number as stack': [...message, 0x73, 0x49, 2],
};
for (const [name, bytes] of Object.entries(errors)) show(`error, ${name}`, reader(0x72, ...bytes, ...rest), (d) => d.readValue());
const longs = {
  'the end': [0x72, 0xae, 0, 0, 0, 0], 'the end, more bits': [0x72, 0xae, 0x82, 1, 1, 1], 'a message': [0x72, 0xed, 0x80, 0x22, 1, 65, 0x2e, 1, 1], 'a kind': [0x72, 0xc5, 0, 0x2e, 1], 'one byte': [0x72, 0xae], 'two bytes': [0x72, 0xae, 0], 'two, and more': [0x72, 0xae, 0x80], 'three': [0x72, 0xae, 0x80, 0],
  'a view': [0x42, 2, 1, 2, 0x56, 0x42, 0, 2, 0, 9], 'a view, long': [0x42, 2, 1, 2, 0x56, 0xc2, 0, 0, 2, 0, 9], 'a view, more bits': [0x42, 2, 1, 2, 0x56, 0xc2, 0x82, 0, 2, 0, 9], 'its place': [0x42, 2, 1, 2, 0x56, 0x42, 0x81, 0, 1, 0, 9], 'its tag': [0x42, 2, 1, 2, 0xd6, 0, 0x42, 0, 2, 0, 9],
  'a view beyond its buffer': [0x42, 2, 1, 2, 0x56, 0x42, 9, 2, 0, 9], 'a view too long': [0x42, 2, 1, 2, 0x56, 0x42, 1, 2, 0, 9],
  'a buffer that nobody has sent': [0x74, 5, 1], 'a key twice': [0x6f, 0x22, 1, 65, 0x30, 0x22, 1, 65, 0x30, 0x7b, 2], 'a list whose count is wrong': [0x61, 1, 0x40, 3, 1, 1], 'a memory of WebAssembly, damaged': [0x6d, 1, 9, 1], 'a memory of WebAssembly': [0x6d, 1, 1, 0xee, 1, 1],
  'a text of a number': [0x73, 0x49, 2, 0xff, 0xff], 'an expression of a number': [0x52, 0x49, 2, 0xff, 0xff],
};
for (const [name, bytes] of Object.entries(longs)) show(`tags in two bytes, ${name}`, reader(...bytes), (d) => d.readValue());
