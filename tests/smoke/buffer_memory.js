// Which buffers have memory of their own, and which share the pool.
'use strict';
const { transcode } = require('buffer');
const show = (name, b) => console.log(name, b.length, b.buffer.byteLength === b.length && b.byteOffset === 0 ? 'own' : 'pool', b.toString('hex'));
show('of', Buffer.of(1, 258, -1));
show('of nothing', Buffer.of());
show('from array', Buffer.from([1, 2]));
show('from text', Buffer.from('abc'));
show('transcode', transcode(Buffer.from('é€'), 'utf8', 'latin1'));
show('transcode to utf16le', transcode(Buffer.from('é€'), 'utf8', 'utf16le'));
show('transcode to utf8', transcode(Buffer.from([0xe9, 0x41]), 'latin1', 'utf8'));
show('transcode to ascii', transcode(Buffer.from('é€a'), 'utf8', 'ascii'));
show('alloc', Buffer.alloc(3));
show('allocUnsafeSlow', Buffer.allocUnsafeSlow(3).fill(1));
show('concat', Buffer.concat([Buffer.from('a'), Buffer.from('b')]));
