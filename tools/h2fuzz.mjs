#!/usr/bin/env node
// Differential fuzzing of HTTP/2 against Node: a server or a client in memory gets frames as a hostile peer would send them (wrong streams, flags, lengths, windows, settings,
// damaged header blocks, floods), in pieces of any length. What it sends back and what the program is told must be the same.
//
//   node tools/h2fuzz.mjs [--only server|client] and the options of tools/fuzz_cases.mjs
import { Random, compare, option } from './fuzz_cases.mjs';

const only = option('--only', '');
const HEAD = `
const http2 = require('node:http2'), { Duplex } = require('node:stream');
const NAMES = ['DATA', 'HEADERS', 'PRIORITY', 'RST', 'SETTINGS', 'PUSH', 'PING', 'GOAWAY', 'WINDOW', 'CONT'];
/** The frames in bytes, as text. (What GOAWAY adds in words is left out.) */
const frames = (b) => { const out = []; let at = 0; if (b.subarray(0, 3).toString() === 'PRI') at = 24;
  while (at + 9 <= b.length) { const n = b.readUIntBE(at, 3), type = b[at + 3], body = b.subarray(at + 9, at + 9 + n); out.push((NAMES[type] ?? type) + ':' + b[at + 4] + ':' + b.readUInt32BE(at + 5) + ':' + (type === 7 ? body.subarray(0, 8) : body).toString('hex').slice(0, 80)); at += 9 + n; }
  if (at !== b.length) out.push('rest ' + (b.length - at)); return out; };
/** (Otherwise the time is in the answer.) */
globalThis.D = { date: 'Thu, 01 Jan 2026 00:00:00 GMT' };
const turn = () => new Promise(setImmediate);
globalThis.play = async (server, bytes, cuts, options, act) => {
  const events = [], ends = [], sent = [], note = (...a) => { if (events.length < 60) events.push(a.join(',')); };
  const why = (e) => (e ? (e.code ?? e.name) + '<' + e.message + '>' : 'none');
  const side = new Duplex({ read() {}, write(b, enc, done) { sent.push(Buffer.from(b)); done(); }, final(done) { ends.push('ends'); done(); }, destroy(e, done) { ends.push('gone'); done(); } });
  side.on('error', (e) => ends.push(why(e)));
  const watch = (s, name) => { s.on('error', (e) => note(name, 'error', why(e))); s.on('aborted', () => note(name, 'aborted')); s.on('close', () => note(name, 'close', s.rstCode)); let n = 0; s.on('data', (d) => { n += d.length; }); s.on('end', () => note(name, 'end', n)); s.on('trailers', (h, f) => note(name, 'trailers', JSON.stringify(h), f)); s.on('frameError', (...a) => note(name, 'frameError', ...a)); };
  const session = server ? http2.performServerHandshake(side, options) : http2.connect('http://h', { ...options, createConnection: () => side });
  session.on('error', (e) => note('session error', why(e))); session.on('close', () => note('session close')); session.on('goaway', (code, last, data) => note('goaway', code, last, data?.toString('hex')));
  session.on('remoteSettings', (s) => note('settings', JSON.stringify(s))); session.on('localSettings', () => note('settings acknowledged')); session.on('frameError', (...a) => note('frameError', ...a)); session.on('ping', (b) => note('ping', b.toString('hex')));
  session.on('altsvc', (...a) => note('altsvc', ...a)); session.on('origin', (o) => note('origin', JSON.stringify(o)));
  session.on('stream', (s, h, f) => { note('stream', s.id, JSON.stringify(h), f); watch(s, 's' + s.id); act?.(s, h, note, session); });
  if (!server) { for (let i = 0; i < 2; i++) { const r = session.request({ ':path': '/' + i, ...(i ? { ':method': 'POST' } : {}) }); r.on('response', (h, f) => note('response', r.id, JSON.stringify(h), f)); r.on('headers', (h) => note('headers', r.id, JSON.stringify(h))); r.on('push', (h) => note('push', JSON.stringify(h))); watch(r, 'r' + i); if (i) r.end('body'); } }
  await turn();
  let at = 0;
  for (const n of [...cuts, bytes.length]) { if (at >= bytes.length || side.destroyed) break; side.push(bytes.subarray(at, at + n)); at += n; await turn(); await turn(); }
  await turn(); if (!side.destroyed) side.push(null); await turn(); await turn(); session.destroy(); await turn(); await turn();
  log.push('events: ' + events.map((e) => e).join(' ; ')); log.push('side: ' + ends); log.push('sent: ' + frames(Buffer.concat(sent)).join(' ; '));
};
`;

const KNOWN = [[':method', 'GET', 2], [':method', 'POST', 3], [':path', '/', 4], [':scheme', 'http', 6], [':scheme', 'https', 7], [':status', '200', 8], [':status', '204', 9], [':status', '304', 11], [':status', '404', 13]];
class Peer {
  constructor(r, server) { this.r = r; this.server = server; this.out = []; this.next = server ? 1 : 2; this.open = server ? [] : [1, 3]; }
  frame(type, flags, id, body = Buffer.alloc(0)) {
    const r = this.r, h = Buffer.alloc(9);
    let n = body.length;
    if (r.chance(0.02)) n = r.of([0, n + 1, Math.max(0, n - 1), 16384, 16385, 0xffffff]);
    h.writeUIntBE(n, 0, 3); h[3] = r.chance(0.01) ? r.int(16) : type; h[4] = r.chance(0.03) ? r.int(256) : flags; h.writeUInt32BE((r.chance(0.01) ? id | 0x80000000 : id) >>> 0, 5);
    this.out.push(h, Buffer.from(body));
  }
  id() { const r = this.r; return r.chance(0.85) && this.open.length ? r.of(this.open) : r.of([0, 1, 2, 3, 4, 5, 7, 9, 99, 0x7fffffff]); }
  int(prefix, first, n) { const k = 2 ** prefix - 1; if (n < k) return [first | n]; const out = [first | k]; n -= k; while (n >= 128) { out.push((n & 127) | 128); n = Math.floor(n / 128); } return [...out, n]; }
  text(t) { const b = Buffer.from(t, 'latin1'); return [...this.int(7, 0, b.length), ...b]; }
  field(name, value) {
    const r = this.r, known = KNOWN.find(([n, v]) => n === name && v === value);
    if (known && r.chance(0.7)) return [0x80 | known[2]];
    return [...r.of([[0], [0x10], [0x40]]), ...this.text(name), ...this.text(value)];
  }
  block(kind) {
    const r = this.r, f = [];
    if (r.chance(0.04)) f.push(this.int(5, 0x20, r.of([0, 100, 4096, 4097, 65536])));
    if (kind === 'request') {
      const all = [[':method', r.of(['GET', 'POST', 'GET', 'CONNECT', 'HEAD', ''])], [':scheme', 'http'], [':path', r.of(['/', '/a?b', '', '*', '/\xe9'])], [':authority', r.of(['h', 'a:80', '', 'a b'])]];
      if (r.chance(0.12)) all.splice(r.int(4), 1); if (r.chance(0.06)) all.push(r.of(all)); if (r.chance(0.05)) all.push([r.of([':status', ':protocol', ':x', ':']), '200']); if (r.chance(0.05)) all.reverse();
      f.push(...all.map(([n, v]) => this.field(n, v)));
    } else if (kind === 'response') { f.push(this.field(':status', r.of(['200', '200', '204', '304', '404', '100', '103', '101', '99', '20', '2000', 'abc', '']))); if (r.chance(0.06)) f.push(this.field(':status', '200')); }
    for (let n = r.int(4); n > 0; n--) f.push(r.of([
      () => this.field(r.of(['a', 'x-long', 'cookie', 'accept', 'te', 'date', 'set-cookie']), r.of(['b', '', 'c=d', 'x'.repeat(r.int(300)), 'trailers', ' padded ', '\xff'])),
      () => this.field(r.of(['connection', 'Upper', 'transfer-encoding', 'keep-alive', 'host', 'a b', 'a\0', '', 'upgrade', 'x\x7f', '\xe9']), r.of(['close', 'chunked', 'h', 'a\r\nb', 'a\0b', '\x01'])),
      () => this.field('content-length', r.of(['0', '5', '-1', '+5', '5 ', '99999999999999999999', '', 'x'])),
      () => [0x80 | r.of([0, 1, 2, 8, 16, 58, 61, 62, 63, 70, 100])], () => [r.of([0x40, 0, 0x10]) | r.int(16), ...this.text('v')], () => [0xff, 0x80, 0x80, 0x80, 0x80, r.int(256)],
      () => [0x00, 0x81, r.int(256), 0x82, r.int(256), r.int(256)], () => [0x40, 1, 97, 0x84, r.int(256), r.int(256), r.int(256), r.int(256)],
    ])());
    let b = Buffer.from(f.flat());
    if (r.chance(0.05) && b.length) { b = Buffer.from(b); b[r.int(b.length)] ^= 1 << r.int(8); }
    if (r.chance(0.02)) b = b.subarray(0, r.int(b.length + 1));
    return b;
  }
  headers(id, kind, end) {
    const r = this.r;
    let b = this.block(kind), flags = end ? 1 : 0;
    if (r.chance(0.08)) { flags |= 0x20; b = Buffer.concat([Buffer.from([r.of([0, 0x80]), 0, 0, r.of([0, 0, id & 255]), r.int(256)]), b]); }
    if (r.chance(0.08)) { const pad = r.of([0, 1, 10, 255]); flags |= 8; b = Buffer.concat([Buffer.from([pad]), b, Buffer.alloc(r.chance(0.8) ? pad : r.int(5))]); }
    if (r.chance(0.12)) {
      const at = r.int(b.length + 1); this.frame(1, flags, id, b.subarray(0, at));
      if (r.chance(0.1)) this.any();
      for (let n = r.chance(0.1) ? r.int(12) : 0; n > 0; n--) this.frame(9, 0, id);
      this.frame(9, r.chance(0.95) ? 4 : 0, r.chance(0.95) ? id : this.id(), b.subarray(at));
    } else this.frame(1, flags | (r.chance(0.98) ? 4 : 0), id, b);
  }
  start() { const r = this.r, id = r.chance(0.95) ? this.next : this.id(); if (id === this.next) { this.next += r.chance(0.9) ? 2 : 1 + r.int(5); this.open.push(id); } this.headers(id, 'request', r.chance(0.5)); }
  data(id = this.id()) { const r = this.r, pad = r.chance(0.1); let b = Buffer.alloc(r.of([0, 1, 5, 100, 5000, 16384, 16385]), 97); if (pad) b = Buffer.concat([Buffer.from([r.of([0, 3, 255])]), b, Buffer.alloc(3)]); this.frame(0, (r.chance(0.3) ? 1 : 0) | (pad ? 8 : 0), id, b); }
  settings() {
    const r = this.r; if (r.chance(0.25)) return this.frame(4, 1, 0, r.chance(0.95) ? undefined : Buffer.alloc(6));
    const list = Array.from({ length: r.int(4) }, () => { const b = Buffer.alloc(6); b.writeUInt16BE(r.of([1, 2, 3, 4, 5, 6, 8, 9, 0, 0xffff]), 0); b.writeUInt32BE(r.of([0, 1, 2, 100, 4096, 16383, 16384, 16777215, 16777216, 65535, 0x7fffffff, 0x80000000, 0xffffffff]), 2); return b; });
    if (r.chance(0.03)) list.push(Buffer.alloc(1 + r.int(5))); this.frame(4, 0, r.chance(0.97) ? 0 : 1, Buffer.concat(list));
  }
  word(...n) { const b = Buffer.alloc(4 * n.length); n.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; }
  any() {
    const r = this.r;
    r.of([
      () => this.data(), () => this.data(), () => this.settings(),
      () => this.frame(2, 0, this.id(), Buffer.concat([this.word(this.id()), Buffer.alloc(r.of([1, 1, 1, 0, 2]))])),
      () => { const id = this.id(), n = r.chance(0.1) ? 1 + r.int(5) : 1; for (let i = 0; i < n; i++) this.frame(3, 0, id, this.word(r.of([0, 2, 5, 7, 8, 11, 99, 0xffffffff]))); },
      () => this.frame(3, 0, this.id(), Buffer.alloc(r.of([0, 3, 5]))),
      () => this.frame(6, r.of([0, 0, 1]), r.chance(0.95) ? 0 : 1, Buffer.alloc(r.of([8, 8, 8, 8, 7, 0, 9]), 7)),
      () => this.frame(7, 0, r.chance(0.95) ? 0 : 1, Buffer.concat([this.word(r.of([0, 1, 3, 0x7fffffff]), r.of([0, 0, 1, 2, 11, 99])), Buffer.from(r.of(['', 'why'])), Buffer.alloc(0)])),
      () => this.frame(8, 0, r.chance(0.3) ? 0 : this.id(), this.word(r.of([0, 1, 100, 65535, 0x7fffffff, 0x80000000, 0x80000001]))), () => this.frame(8, 0, this.id(), Buffer.alloc(r.of([0, 3, 5]))),
      () => this.headers(this.id(), r.of(['trailers', 'request', 'response']), r.chance(0.7)),
      () => this.frame(5, 4, this.id(), Buffer.concat([this.word(r.of([2, 2, 4, 6, 1, 0])), this.block('request')])),
      () => this.frame(9, 4, this.id(), this.block('trailers')), () => this.frame(r.of([10, 12, 11, 16, 200]), r.int(256), r.of([0, this.id()]), Buffer.from(r.of(['', '\0\x05h2=":1"', '\0\x08http://ah2=":1"', '\0\x08http://b', 'junk', '\0\xff']), 'latin1')),
      () => { const b = Buffer.from(Array.from({ length: r.int(30) }, () => r.int(256))); this.out.push(b); },
    ])();
  }
  bytes() {
    const r = this.r;
    if (this.server) this.out.push(r.chance(0.98) ? Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n') : Buffer.from(r.of(['PRI * HTTP/2.0\r\n\r\nSM\r\n\r', 'GET / HTTP/1.1\r\n\r\n', 'PRI * HTTP/2.0\r\n\r\nXX\r\n\r\n', ''])));
    if (r.chance(0.97)) { const s = r.chance(0.6); if (s) this.frame(4, 0, 0); else { const b = this.out.length; this.settings(); if (this.out.length === b) this.frame(4, 0, 0); } }
    for (let n = 1 + r.int(8); n > 0; n--) {
      if (r.chance(0.4)) { if (this.server) this.start(); else { const id = r.of([1, 3]); this.headers(id, 'response', r.chance(0.3)); if (r.chance(0.5)) this.data(id); } } else this.any();
    }
    return Buffer.concat(this.out);
  }
}
const OPTIONS = [{}, {}, {}, { maxSessionInvalidFrames: 2 }, { maxHeaderListPairs: 5 }, { settings: { maxConcurrentStreams: 1, initialWindowSize: 10 } }, { settings: { maxHeaderListSize: 100, headerTableSize: 0 } }, { settings: { enableConnectProtocol: true, enablePush: false } }, { strictFieldWhitespaceValidation: false }, { maxSessionMemory: 1 }, { maxSettings: 2 }, { maxReservedRemoteStreams: 1 }, { settings: { maxFrameSize: 16385 } }];
const ACTS = ['undefined', "(s) => { if (!s.destroyed) { try { s.respond({ ...D, ':status': 200, a: 'b' }); s.end('hello'); } catch (e) { say('act', e); } } }", "(s) => { try { s.respond(D, { waitForTrailers: true }); s.on('wantTrailers', () => s.sendTrailers({ t: '1' })); s.end('x'.repeat(200)); } catch (e) { say('act', e); } }",
  "(s) => { try { s.close(8); } catch (e) { say('act', e); } }", "(s) => { try { s.respond(D, { endStream: true }); } catch (e) { say('act', e); } }", "(s) => { try { s.pushStream({ ':path': '/p' }, (e, p) => { if (e) return say('push', e); p.on('error', (e) => say('p', e)); p.respond({ ...D, ':status': 200 }); p.end('pushed'); }); s.respond(D); s.end(); } catch (e) { say('act', e); } }", "(s, h, note, session) => { session.goaway(0); s.additionalHeaders({ ':status': 103 }); s.respond(D); s.end('late'); }"];
await compare({
  name: 'h2fuzz', head: HEAD,
  sources: (seed, cases) => {
    const r = new Random(seed);
    return Array.from({ length: cases }, () => {
      const server = only ? only === 'server' : r.chance(0.65), bytes = new Peer(r, server).bytes(), cuts = r.chance(0.5) ? [] : Array.from({ length: r.int(6) }, () => r.of([1, 3, 8, 9, 10, 24, 33, 50, 200]));
      return `return play(${server}, Buffer.from('${bytes.toString('base64')}', 'base64'), ${JSON.stringify(cuts)}, ${JSON.stringify(r.of(OPTIONS))}, ${server ? r.of(ACTS) : 'undefined'});`;
    });
  },
});
