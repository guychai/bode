'use strict';
// Offsets, ends, encodings and values at the edges, as Node takes them.
const { transcode } = require('buffer');
const { StringDecoder } = require('string_decoder');
const show = (v) => (Buffer.isBuffer(v) ? `<${v.toString('hex')}>` : JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? `${x}n` : x)));
const run = (what, f) => { let r; try { r = show(f()); } catch (e) { r = `${e.name} ${e.code} ${e.message}`; } console.log(what, r); };
const text = 'hello world hello', wide = Buffer.from(text, 'utf16le'), odd = Buffer.from('hallo');
const offsets = [undefined, 0, 1, 4, 5, 6, 16, 17, 18, 34, 100, -1, -2, -5, -17, -34, -100, 1.5, -0.5, NaN, Infinity, -Infinity];
const ends = [undefined, 0, 1, 5, 6, 13, 17, 100, -1];
for (const [name, value, encoding] of [['text', 'hello'], ['empty', ''], ['bytes', Buffer.from('llo')], ['none', Buffer.alloc(0)], ['number', 111], ['number', -145], ['wide', 'l', 'ucs2'], ['wide empty', '', 'utf16le'], ['wide bytes', Buffer.from('l\0o'), 'utf16le'], ['hex', '6c6c', 'hex'], ['ascii', '\u016c', 'ascii']]) {
  const b = encoding === 'utf16le' || encoding === 'ucs2' ? wide : Buffer.from(text), all = [];
  for (const offset of offsets) for (const end of ends) all.push(end === undefined && encoding ? b.indexOf(value, offset, encoding) : b.indexOf(value, offset, end, encoding), end === undefined && encoding ? b.lastIndexOf(value, offset, encoding) : b.lastIndexOf(value, offset, end, encoding));
  console.log(name, encoding, all.join(' '));
}
for (const encoding of ['', null, 'nope', 0, 'UTF-16LE', ['hex'], new String('hex')]) {
  const of = JSON.stringify(encoding);
  run(`toString ${of}`, () => odd.toString(encoding));
  run(`from ${of}`, () => Buffer.from('6162', encoding));
  run(`write ${of}`, () => { const b = Buffer.alloc(4); return [b.write('6162', 0, 4, encoding), b.toString('hex')]; });
  run(`fill ${of}`, () => Buffer.alloc(4).fill('6162', 0, 4, encoding));
  run(`indexOf ${of}`, () => (encoding === null ? 0 : odd.indexOf('lo', 0, 5, encoding)));
  run(`byteLength ${of}`, () => Buffer.byteLength('6162', encoding));
  run(`transcode ${of}`, () => transcode(odd, encoding, 'latin1'));
  run(`decoder ${of}`, () => new StringDecoder(encoding).encoding);
}
for (const name of ['latin1', 'ascii', 'utf8', 'hex', 'base64', 'base64url', 'ucs2']) {
  for (const [start, end] of [[0, 8], [3, 8], [5, 8], [8, 6], [8, 9], [undefined, 5], [-1, 3], [2, -1], [1.9, 4.9]]) run(`${name}Slice ${start} ${end}`, () => odd[`${name}Slice`](start, end));
  for (const [offset, length] of [[0, 100], [4, 3], [5, 1], [6, 1], [-1, 1], [1, -1], [undefined, 3], [1.5, 2]]) run(`${name}Write ${offset} ${length}`, () => { const b = Buffer.alloc(5); return [b[`${name}Write`]('6162YWJj', offset, length), b.toString('hex')]; });
  run(`${name} empty`, () => Buffer.alloc(0)[`${name}Slice`](-1, 5));
}
for (const name of ['UInt8', 'Int8', 'UInt16LE', 'UInt16BE', 'Int16LE', 'Int16BE', 'UInt32LE', 'UInt32BE', 'Int32LE', 'Int32BE', 'FloatLE', 'DoubleBE', 'BigInt64LE']) {
  for (const offset of [undefined, 1n, null, '1', NaN, 1.5, -1, 9]) run(`read${name} ${offset}`, () => Buffer.from('0123456789abcdef01', 'hex')[`read${name}`](offset));
}
run('alloc', () => [Buffer.alloc(1.5, 'ab').toString('hex'), Buffer.alloc(2.9, 7).toString('hex')]);
run('fill order', () => Buffer.alloc(4).fill('zz', -2, 4, 'hex'));
run('fill order', () => Buffer.alloc(4).fill('zz', 3, 2, 'hex'));
run('fill order', () => Buffer.alloc(4).fill('zz', 0, 4, 'hex'));
run('fill order', () => Buffer.alloc(4).fill('a', 0.5, 4, 'nope'));
for (const s of ['soft\u00adhyphen', 'a\u200bb\u2060', '\ufffd\ufeff', 'a\u{e0001}😀', '\udc00\u200b']) for (const to of ['latin1', 'ascii', 'utf16le']) run(`transcode ${escape(s)} ${to}`, () => transcode(Buffer.from(s, 'utf16le'), 'ucs2', to));
for (const bytes of ['00d861', '616200', '00d8', '6100d8']) run(`transcode ${bytes}`, () => transcode(Buffer.from(bytes, 'hex'), 'ucs2', 'ucs2'));
for (const enc of ['', 'nope', 'UTF-8', 'Ucs-2', null, undefined]) run(`stringLength ${enc}`, () => Buffer.stringLength(Buffer.from('abcd'), enc));
