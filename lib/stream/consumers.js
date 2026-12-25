'use strict';
const { TextDecoder } = require('internal/encoding');
const { Blob } = require('internal/blob');

async function blob(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return new Blob(chunks);
}
async function arrayBuffer(stream) { return (await blob(stream)).arrayBuffer(); }
async function buffer(stream) { return Buffer.from(await arrayBuffer(stream)); }
async function bytes(stream) { return new Uint8Array(await arrayBuffer(stream)); }
async function text(stream) {
  const decoder = new TextDecoder();
  let out = '';
  for await (const chunk of stream) out += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
  return out + decoder.decode();
}
async function json(stream) { return JSON.parse(await text(stream)); }
module.exports = { arrayBuffer, blob, buffer, bytes, text, json };
