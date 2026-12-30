// Frames of HTTP/2 that a hostile peer may send, for ORIGIN, ALTSVC and GOAWAY: empty, too short, with lengths beyond their end, one after the other. The expected
// texts, in h2_odd_frames.txt, are those of Node: `node tests/smoke/h2_odd_frames.js --write` writes them.
'use strict';
const fs = require('fs'), http2 = require('http2'), { Duplex } = require('stream');
const lines = [];
const frame = (type, id, body, flags = 0) => { const h = Buffer.alloc(9), b = Buffer.from(body, 'latin1'); h.writeUIntBE(b.length, 0, 3); h[3] = type; h[4] = flags; h.writeUInt32BE(id, 5); return Buffer.concat([h, b]); };
const turn = () => new Promise(setImmediate);
const CASES = {
  'empty ORIGIN': [frame(12, 0, '')], 'ORIGIN': [frame(12, 0, '\0\x01a\0\x02bc')], 'ORIGIN, then an empty one': [frame(12, 0, '\0\x01a'), frame(12, 0, '')], 'ORIGIN too long': [frame(12, 0, '\0\x05a')], 'ORIGIN of one byte': [frame(12, 0, '\0')], 'ORIGIN of a stream': [frame(12, 1, '\0\x01a')],
  'empty ALTSVC': [frame(10, 0, '')], 'ALTSVC': [frame(10, 0, '\0\x01oh2')], 'ALTSVC, then an empty one': [frame(10, 0, '\0\x01oh2'), frame(10, 0, '')], 'ALTSVC without origin': [frame(10, 0, '\0\0h2')], 'ALTSVC without value': [frame(10, 0, '\0\x01o')],
  'ALTSVC of a stream': [frame(10, 1, '\0\0h2')], 'ALTSVC of a stream with origin': [frame(10, 1, '\0\x01oh2')], 'ALTSVC too long': [frame(10, 0, '\0\x09oh2')], 'ALTSVC of one byte': [frame(10, 0, '\0')],
  'GOAWAY twice': [frame(7, 0, '\0\0\0\0\0\0\0\0hi'), frame(7, 0, '\0'.repeat(8))], 'GOAWAY too short': [frame(7, 0, '\0'.repeat(7))],
};
(async () => {
  for (const [name, list] of Object.entries(CASES)) {
    const events = [], side = new Duplex({ read() {}, write(b, enc, done) { done(); } });
    side.on('error', () => {});
    const session = http2.connect('http://h', { createConnection: () => side });
    for (const k of ['altsvc', 'origin', 'goaway', 'error']) session.on(k, (...a) => events.push(k + ' ' + a.map((x) => (x instanceof Error ? x.message : Buffer.isBuffer(x) ? x.toString() : JSON.stringify(x)))));
    const r = session.request({ ':path': '/' });
    r.on('error', (e) => events.push('request: ' + e.message));
    await turn();
    try { for (const b of [frame(4, 0, ''), ...list]) { side.push(b); await turn(); } } catch (e) { events.push('thrown: ' + e.message); }
    await turn();
    lines.push(name + ': ' + events.join(' | '));
    session.destroy();
    await turn();
  }
  const file = __filename.replace(/js$/, 'txt');
  if (process.argv[2] === '--write') return fs.writeFileSync(file, lines.join('\n') + '\n');
  const want = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  for (let i = 0; i < Math.max(want.length, lines.length); i++) {
    if (lines[i] !== want[i]) { console.error(`${lines[i]}\n  expected: ${want[i]}`); process.exitCode = 1; }
  }
})();
