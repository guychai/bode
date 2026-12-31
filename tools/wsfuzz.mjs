#!/usr/bin/env node
// Differential fuzzing of the clients that keep an answer open, against Node: WebSocket gets frames as a hostile server would send them (fragments, control frames among them,
// wrong lengths, masks, bits and codes, broken UTF-8 and compression, odd handshakes), EventSource gets streams with odd line ends, broken UTF-8 and endless lines, both in
// pieces of any length. The events, and for WebSocket the frames that the client sends back, must be the same.
//
//   node tools/wsfuzz.mjs [--kind socket|events] and the options of tools/fuzz_cases.mjs
import zlib from 'node:zlib';
import { Random, compare, option } from './fuzz_cases.mjs';

const kind = option('--kind', '');
const HEAD = `
const net = require('node:net'), { createHash } = require('node:crypto');
const turn = () => new Promise(setImmediate), sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const short = (d) => { const t = typeof d === 'string' ? JSON.stringify(d) : Buffer.from(d).toString('hex'); return (typeof d === 'string' ? '' : 'b') + (t.length > 80 ? createHash('md5').update(t).digest('hex') + '#' + t.length : t); };
const pieces = async (c, all, cuts, end) => { let at = 0; for (const n of [...cuts, all.length]) { if (at >= all.length || c.destroyed) break; c.write(all.subarray(at, at + n)); at += n; await turn(); await turn(); } if (end === 1) c.end(); else if (end === 2) c.destroy(); else if (end === 3) c.resetAndDestroy(); };
const serve = async (f) => { const all = new Set(), server = net.createServer((c) => { all.add(c); c.setNoDelay(true).on('error', () => {}).on('close', () => all.delete(c)); f(c); }); await new Promise((done) => server.listen(0, '127.0.0.1', done)); return { port: server.address().port, stop() { server.close(); for (const c of all) c.destroy(); } }; };
/** The frames of a client, without their mask. */
const frames = (b) => { const out = []; let at = 0; while (at + 6 <= b.length) { let n = b[at + 1] & 127, k = 2; if (n === 126) { n = b.readUInt16BE(at + 2); k = 4; } else if (n === 127) { n = Number(b.readBigUInt64BE(at + 2)); k = 10; }
  const key = b.subarray(at + k, at + k + 4), d = Buffer.from(b.subarray(at + k + 4, at + k + 4 + n)); for (let i = 0; i < d.length; i++) d[i] ^= key[i & 3]; out.push(b[at].toString(16) + ((b[at + 1] & 128) ? '' : ' unmasked') + ':' + (b[at] === 0x88 ? d.toString('hex') : short(d))); at += k + 4 + n; } if (at !== b.length) out.push('rest'); return out; };
globalThis.socket = async ({ head, protocols, bytes, cuts, end, together, binary, acts }) => {
  const got = [], events = [], note = (t) => { if (events.length < 40) events.push(t); };
  const { port, stop } = await serve((c) => { let text = '', open = false; c.on('data', (d) => { if (open) { got.push(d); return; } text += d.toString('latin1'); if (!text.includes('\\r\\n\\r\\n')) return; open = true;
    const key = /sec-websocket-key: (\\S+)/i.exec(text)[1], accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64'), h = Buffer.from(head.replace('ACCEPT', accept), 'latin1'), all = Buffer.from(bytes, 'base64');
    if (together) pieces(c, Buffer.concat([h, all]), [h.length + (cuts[0] ?? all.length), ...cuts.slice(1)], end); else { c.write(h); setTimeout(() => pieces(c, all, cuts, end), 3); } }); });
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/', protocols);
  ws.binaryType = binary ? 'arraybuffer' : 'blob';
  let done; const over = new Promise((r) => { done = r; });
  ws.onopen = () => { note('open ' + ws.protocol + '|' + ws.extensions); for (const [what, ...a] of acts) { try { if (what === 'send') ws.send(...a); else if (what === 'close') ws.close(...a); } catch (e) { note('!' + e.name); } } };
  let waits = Promise.resolve();
  ws.onmessage = (e) => { let { data } = e; // (Node leaves out the mark at the start of a text, browsers do not)
    if (typeof data === 'string') data = data.replace(/^\ufeff/, ''); if (typeof data === 'object' && !(data instanceof ArrayBuffer)) { const i = events.push('?') - 1; waits = waits.then(async () => { events[i] = 'blob ' + short(await data.arrayBuffer()); }); } else note(short(data)); };
  ws.onerror = () => note('error ' + ws.readyState); ws.onclose = (e) => { note('close ' + e.code + ' ' + JSON.stringify(e.reason) + ' ' + e.wasClean); done(); };
  await Promise.race([over, sleep(60)]); await waits; await turn(); await turn();
  log.push('events: ' + events.join(', ')); log.push('state ' + ws.readyState + (acts.at(-1)?.[1] === 'late' ? '' : ' waits ' + ws.bufferedAmount)); log.push('sent: ' + frames(Buffer.concat(got)).join(', '));
  ws.onclose = ws.onerror = ws.onmessage = null; stop(); await turn();
};
globalThis.stream = async ({ head, bytes, cuts, end }) => {
  const events = [], note = (t) => { if (events.length < 40) events.push(t); }; let n = 0;
  const { port, stop } = await serve((c) => { c.on('data', (d) => { const last = /last-event-id: (.*)/i.exec(d.toString('latin1'))?.[1]; note('request ' + (last === undefined ? '' : JSON.stringify(last))); if (n++ > 0) { c.end('HTTP/1.1 204 No\\r\\n\\r\\n'); return; } c.write(head, 'latin1'); pieces(c, Buffer.from(bytes, 'base64'), cuts, end); }); });
  const es = new EventSource('http://127.0.0.1:' + port + '/', { node: { reconnectionTime: 5 } });
  let done; const over = new Promise((r) => { done = r; });
  es.onopen = () => note('open'); es.onerror = () => { note('error ' + es.readyState); if (es.readyState === 2) done(); };
  const event = (e) => note(e.type + ' ' + short(e.data) + ' ' + JSON.stringify(e.lastEventId)); es.onmessage = event; for (const t of ['a', 'b c', 'open2', '\\u00e9']) es.addEventListener(t, event);
  await Promise.race([over, sleep(60)]); es.close(); stop(); await turn();
  log.push(events.join(', '));
};
`;

const bad8 = [[0xff], [0xc0, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xe2, 0x82], [0x80], [0xf0, 0x9f, 0x92]];
function text(r) {
  const parts = [];
  for (let i = r.int(4); i >= 0; i--) parts.push(Buffer.from(r.of(['', 'a', 'hello', 'é', '€uro', '💩', '\0', '\ufeff', '\n', 'x'.repeat(r.of([120, 125, 126, 127, 1000, 65535, 65536, 70000]))])));
  if (r.chance(0.08)) parts.splice(r.int(parts.length + 1), 0, Buffer.from(r.of(bad8)));
  return Buffer.concat(parts);
}
function frameOf(r, opcode, fin, data, bits = 0) {
  let n = data.length, form = n > 65535 ? 127 : n > 125 ? 126 : n;
  if (r.chance(0.03)) form = r.of([126, 127]); // longer than it has to be
  if (r.chance(0.015)) n = r.of([n + 1, 0x7fffffff, 0x80000000, 2 ** 40, 134217728, 134217729]);
  if (n > 65535) form = 127; else if (n > 125 && form < 126) form = 126;
  const head = [(fin ? 0x80 : 0) | bits | opcode, form < 126 ? n : form];
  if (r.chance(0.01)) head[0] ^= 1 << r.int(8);
  if (r.chance(0.01)) head[1] |= 0x80;
  const wide = Buffer.alloc(form === 126 ? 2 : form === 127 ? 8 : 0);
  if (form === 126) wide.writeUInt16BE(n & 0xffff); else if (form === 127) { wide.writeBigUInt64BE(BigInt(n)); if (r.chance(0.02)) wide[0] = r.of([0x80, 1]); }
  return Buffer.concat([Buffer.from(head), wide, data]);
}
function control(r) {
  const what = r.int(10);
  if (what < 4) return frameOf(r, 9, !r.chance(0.03), r.chance(0.9) ? Buffer.from('p'.repeat(r.of([0, 1, 4, 125]))) : Buffer.alloc(126));
  if (what < 7) return frameOf(r, 10, true, Buffer.from('q'.repeat(r.int(5))));
  const code = Buffer.alloc(2);
  code.writeUInt16BE(r.of([1000, 1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1011, 1012, 1014, 1015, 1016, 2999, 3000, 4999, 5000, 0, 999, 65535]));
  return frameOf(r, 8, !r.chance(0.03), r.of([Buffer.alloc(0), code, code, Buffer.concat([code, Buffer.from('bye é')]), Buffer.concat([code, Buffer.from(r.of(bad8))]), Buffer.from([3]), Buffer.concat([code, Buffer.alloc(123, 'r')]), Buffer.concat([code, Buffer.alloc(124, 'r')])]));
}
/** Messages of a server. `window` is that of its compressor, or 0. */
function messages(r, window, takeover) {
  const out = [];
  let packer = '';
  for (let i = r.int(6); i >= 0; i--) {
    if (r.chance(0.3)) { out.push(control(r)); continue; }
    const binary = r.chance(0.3), plain = binary ? Buffer.from(Array.from({ length: r.of([0, 1, 5, 200]) }, () => r.int(256))) : text(r), pack = window > 0 ? r.chance(0.75) : r.chance(0.02);
    let data = plain;
    if (pack) {
      const options = { windowBits: window || 15, finishFlush: zlib.constants.Z_SYNC_FLUSH };
      if (takeover && packer.length > 0) options.dictionary = Buffer.from(packer, 'latin1').subarray(-(1 << options.windowBits));
      data = zlib.deflateRawSync(plain, options);
      if (!r.chance(0.05)) data = data.subarray(0, -4); // as the extension wants it
      packer += plain.toString('latin1');
      if (r.chance(0.04) && data.length > 0) { data = Buffer.from(data); data[r.int(data.length)] ^= 1 << r.int(8); }
      if (r.chance(0.03)) data = data.subarray(0, r.int(data.length + 1));
      if (r.chance(0.03)) data = Buffer.concat([data, Buffer.from([1, 0, 0, 255, 255])]);
    }
    const parts = r.chance(0.5) ? 1 : 1 + r.int(5);
    for (let k = 0, at = 0; k < parts; k++) {
      const to = k === parts - 1 ? data.length : at + r.int(data.length - at + 1);
      const first = k === 0 ? !r.chance(0.02) : r.chance(0.02);
      out.push(frameOf(r, first ? (binary ? 2 : 1) : 0, k === parts - 1 ? !r.chance(0.02) : r.chance(0.02), data.subarray(at, to), pack && (k === 0 ? !r.chance(0.02) : r.chance(0.02)) ? 0x40 : 0));
      at = to;
      if (k < parts - 1 && r.chance(0.25)) out.push(control(r));
    }
  }
  if (r.chance(0.5)) out.push(frameOf(r, 8, true, Buffer.from([3, 232])));
  return Buffer.concat(out);
}
const cutsOf = (r, n) => Array.from({ length: r.of([0, 0, 1, 3, 12]) }, () => (r.chance(0.6) ? 1 + r.int(12) : 1 + r.int(n)));
function socketCase(r) {
  const packs = r.chance(0.5), bits = r.of([0, 0, 0, 9, 10, 15]), keeps = r.chance(0.6);
  let extension = packs ? `permessage-deflate${bits ? `; server_max_window_bits=${bits}` : ''}${keeps ? '' : '; server_no_context_takeover'}${r.chance(0.2) ? '; client_no_context_takeover' : ''}${r.chance(0.1) ? '; client_max_window_bits=10' : ''}` : '';
  if (r.chance(0.05)) extension = r.of(['permessage-deflate; server_max_window_bits=7', 'permessage-deflate; server_max_window_bits=16', 'permessage-deflate; server_max_window_bits=x', 'permessage-deflate; server_max_window_bits', 'permessage-deflate; foo', 'foo', 'permessage-deflate, permessage-deflate', 'x-webkit-deflate-frame', 'Permessage-Deflate', 'permessage-deflate;server_max_window_bits="10"', 'permessage-deflate; server_max_window_bits=10; server_max_window_bits=11', ',']);
  const protocols = r.chance(0.25) ? ['one', 'two'] : [], lines = ['HTTP/1.1 101 Switching Protocols', `Upgrade: ${r.chance(0.96) ? 'websocket' : r.of(['WebSocket', 'websocket, h2c', 'x', ''])}`, `Connection: ${r.chance(0.96) ? 'Upgrade' : r.of(['close', 'UPGRADE', 'xupgrade'])}`];
  lines.push(`Sec-WebSocket-Accept: ${r.chance(0.97) ? 'ACCEPT' : r.of(['ACCEPT=', 'x', 'accept', 'ACCEPT, ACCEPT'])}`);
  if (extension) lines.push(`Sec-WebSocket-Extensions: ${extension}`);
  if (protocols.length > 0 ? r.chance(0.9) : r.chance(0.03)) lines.push(`Sec-WebSocket-Protocol: ${r.chance(0.9) ? 'two' : r.of(['three', 'one, two', 'ONE', ''])}`);
  if (r.chance(0.02)) lines[0] = r.of(['HTTP/1.1 200 OK', 'HTTP/1.0 101 X', 'HTTP/1.1 301 Moved\r\nLocation: /x', 'HTTP/1.1 401 No', 'HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 101 X']);
  if (r.chance(0.03)) lines.push(r.of(['Content-Length: 5', 'Transfer-Encoding: chunked', 'Connection: close', lines[3]]));
  const bytes = messages(r, packs ? bits || 15 : 0, keeps), acts = [];
  if (r.chance(0.3)) acts.push(['send', r.of(['', 'hi', 'é'.repeat(100), 'y'.repeat(66000)])]);
  if (r.chance(0.12)) acts.push(['close', ...r.of([[], [1000], [3000, 'why'], [1000, 'é'.repeat(61)]])]);
  if (r.chance(0.1)) acts.push(['send', 'late']);
  return `return socket(${JSON.stringify({ head: `${lines.join('\r\n')}\r\n\r\n`, protocols, bytes: bytes.toString('base64'), cuts: cutsOf(r, bytes.length + 1), end: r.of([0, 1, 1, 2, 3]) === 3 ? 0 : r.of([0, 1, 1, 2]), together: r.chance(0.4), binary: r.chance(0.6), acts })});`;
}
function streamCase(r) {
  const end = () => r.of(['\n', '\n', '\r\n', '\r', '\n\n', '\r\r', '\r\n\r\n', '\n\r', '']), out = [];
  if (r.chance(0.15)) out.push(Buffer.from(r.of(['\ufeff', '\ufeff\ufeff', ' \ufeff'])));
  for (let i = 1 + r.int(14); i >= 0; i--) {
    const field = r.of(['data', 'data', 'data', 'data', 'id', 'event', 'retry', 'Data', 'data ', ' data', '', 'x', 'dat\0a']), value = field === 'retry' && r.chance(0.8) ? r.of(['1', '10', '0', '-1', '1e1', ' 5', '5 ', '99999999999999999999', '\u0661', '1.5']) : field === 'event' ? r.of(['a', 'b c', 'open2', 'message', '', 'é', 'error2']) : r.of(['', 'one', 'é€💩', ' two', ':', 'a:b', '\0', '\ufeff', '\u2028', '\u0085', '\v\f', 'z'.repeat(70000), 'id: 3', '\ud7ff']);
    out.push(Buffer.from(`${field}${r.of([': ', ':', ':  ', '', ':\t'])}${value}`));
    if (r.chance(0.04)) out.push(Buffer.from(r.of(bad8)));
    out.push(Buffer.from(end()));
    if (r.chance(0.35)) out.push(Buffer.from(r.of(['\n', '\r\n', '\r', '\n\n'])));
  }
  const bytes = Buffer.concat(out), type = r.chance(0.93) ? 'text/event-stream' : r.of(['text/event-stream; charset=utf-16', 'text/event-stream;x', 'TEXT/EVENT-STREAM', 'text/plain', 'text/event-stream, text/plain', '', 'text/event-streamx']);
  return `return stream(${JSON.stringify({ head: `HTTP/1.1 ${r.chance(0.97) ? 200 : r.of([201, 204, 206, 404, 500])} X\r\ncontent-type: ${type}\r\nconnection: close\r\n\r\n`, bytes: bytes.toString('base64'), cuts: cutsOf(r, bytes.length + 1), end: r.of([1, 1, 1, 2]) })});`;
}
const sources = (seed, cases) => { const r = new Random(seed); return Array.from({ length: cases }, () => ((kind || r.of(['socket', 'socket', 'events'])) === 'socket' ? socketCase(r) : streamCase(r))); };
/** The connection failed for a reason that both told the server; Node reads on all the same, and may still find a close frame, or a second thing that is wrong. */
const stays = (source, node, bode) => {
  const reason = /, ?88:03(?:ea|ef|f1|f0)|sent: 88:03(?:ea|ef|f1|f0)/, part = (t, what) => new RegExp(`${what}: ([^;]*)`).exec(t)?.[1] ?? '';
  if (reason.test(node) && part(node, 'sent') === part(bode, 'sent') && /close 1006 "" false$/.test(part(bode, 'events').trim())) return 'Node reads on after it failed the connection';
  if (/88:03ea4578706563746564205253563120746f20626520636c6561722e/.test(bode)) return 'Node takes RSV1 on the later pieces of a message'; // RFC 7692, 6.1
  return undefined;
};
await compare({ name: 'wsfuzz', sources, head: HEAD, again: 3, stays, flags: ['--experimental-eventsource'] });
