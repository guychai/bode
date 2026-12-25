'use strict';
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { TextDecoder } = require('internal/encoding');

async function chunks(stream) {
  if (typeof stream?.[Symbol.asyncIterator] !== 'function' && typeof stream?.[Symbol.iterator] !== 'function') throw new ERR_INVALID_ARG_TYPE('stream', ['AsyncIterable', 'Iterable'], stream);
  const out = [];
  for await (const chunk of stream) out.push(chunk);
  return out;
}
async function blob(stream) { return new (require('buffer').Blob)(await chunks(stream)); }
async function buffer(stream) { return Buffer.concat((await chunks(stream)).map(toBytes)); }
async function bytes(stream) { const b = await buffer(stream); return new Uint8Array(b.buffer, b.byteOffset, b.byteLength); }
async function arrayBuffer(stream) { const b = await buffer(stream); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
async function text(stream) {
  const decoder = new TextDecoder();
  let out = '';
  for (const chunk of await chunks(stream)) out += typeof chunk === 'string' ? decoder.decode() + chunk : decoder.decode(chunk, { stream: true });
  return out + decoder.decode();
}
async function json(stream) { return JSON.parse(await text(stream)); }
async function array(stream) { return chunks(stream); }
function toBytes(chunk) {
  if (typeof chunk === 'string') return Buffer.from(chunk);
  if (ArrayBuffer.isView(chunk)) return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  return Buffer.from(chunk);
}
module.exports = { array, arrayBuffer, blob, buffer, bytes, text, json };
