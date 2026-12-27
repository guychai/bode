#!/usr/bin/env node
// Random HTTP/1 messages, sound ones and bad ones: what the parser tells of them must be the same in one piece, in several, and in Node.
//
//   node tools/httpfuzz.mjs [--count N] [--seed N] [--bin PATH] [--node PATH] [--show N]
//
// In one piece most heads take the short way of src/node_http_head.blood, in pieces the scanner of src/node_http.blood reads them.
// A difference between the two is a way to smuggle requests, so there must be none.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const self = fileURLToPath(import.meta.url);

function random(seed) {
  let s = (seed * 2654435761 + 12345) >>> 0;
  const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  const below = (n) => next() % n;
  return { below, pick: (a) => a[below(a.length)], chance: (p) => below(1000) < p * 1000 };
}

const METHODS = ['GET', 'GET', 'GET', 'POST', 'POST', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'PATCH', 'CONNECT', 'PURGE', 'get', 'GE', 'PRI', 'M-SEARCH', 'QUERY'];
const URLS = ['/', '/a/b?c=d&e', '/%20', '/x?y?z', '/a#b', '*', 'http://h/p', 'h:80', '/\xe9', '/a b', '', '//', '/\x7f', '/\t', '?a'];
const LENGTHS = ['0', '3', '5', '05', '+5', '-1', '5 ', '5, 5', '0x5', '', '99999999999999', '4294967296', '4294967301', '999999999999999', '9999999999999999', '18446744073709551616', '18446744073709551621', '5a'];
const FIELDS = [
  (r) => `Host: ${r.pick(['h', 'a.b:80', '', 'h h'])}`, () => 'hOsT:h', () => 'Accept: */*', () => 'A:b', () => 'A: \tb', () => 'Cookie: a=1; b=2', () => 'X-\xe9: 1', () => 'X: \xe9\xff', () => 'X: a\tb',
  (r) => `Content-Length: ${r.pick(LENGTHS)}`, (r) => `content-length:${r.pick(['3', '5'])}`, (r) => `Content-Length: ${r.pick(['3', '5'])}`,
  (r) => `Transfer-Encoding: ${r.pick(['chunked', 'chunked', 'Chunked', 'gzip', 'gzip, chunked', 'chunked, gzip', 'chunked, chunked', 'xchunked', 'chunkedx', ' chunked ', 'identity', '', '\x0bchunked', '"chunked"'])}`,
  (r) => `Connection: ${r.pick(['close', 'keep-alive', 'Keep-Alive', 'upgrade', 'close, keep-alive', 'keep-alive, upgrade', 'x', '', 'closed'])}`, () => 'Proxy-Connection: close',
  (r) => `Upgrade: ${r.pick(['websocket', 'h2c', ''])}`, () => 'Expect: 100-continue', () => 'A : b', () => ' A: b', () => ': b', () => 'A', () => 'A: b\x00c', () => 'A: b\x01', () => 'A: b\x7f', () => 'A: b\rc', () => 'A: b ', () => 'A:', () => 'A: ',
  () => 'A: b\r\n folded', () => 'A: b\r\n\tfolded', (r) => `X-Long: ${'y'.repeat(r.below(300))}`, () => '__proto__: z', () => 'Transfer_Encoding: chunked', () => 'Content-Length : 3', () => 'Transfer-Encoding : chunked', () => 'A: b\nC: d',
];
const BODIES = ['', '', 'abc', 'abcde', '3\r\nabc\r\n0\r\n\r\n', '3;x=y\r\nabc\r\n0\r\nT: 1\r\n\r\n', '0\r\n\r\n', '3\nabc\n0\n\n', '3\r\nabcd\r\n0\r\n\r\n', 'ffffffffffffffffff\r\n', '0x3\r\nabc\r\n0\r\n\r\n', '3 \r\nabc\r\n0\r\n\r\n', '\r\n', '5\r\nabc'];

function message(r, request) {
  const end = () => (r.chance(0.02) ? r.pick(['\n', '\r', '\r\r\n', '\n\r\n']) : '\r\n');
  const version = r.chance(0.9) ? r.pick(['HTTP/1.1', 'HTTP/1.1', 'HTTP/1.1', 'HTTP/1.0']) : r.pick(['HTTP/1.2', 'HTTP/2.0', 'HTTP/0.9', 'http/1.1', 'HTTP/1.', 'HTTP/11', 'HTTP/1.1 ', 'ICE/1.0']);
  const gap = () => (r.chance(0.02) ? r.pick(['  ', '\t', '']) : ' ');
  let s = request ? (r.chance(0.8) ? r.pick(METHODS.slice(0, 10)) : r.pick(METHODS)) + gap() + (r.chance(0.8) ? r.pick(URLS.slice(0, 4)) : r.pick(URLS)) + gap() + version
    : version + gap() + r.pick(['200', '200', '204', '304', '404', '100', '101', '103', '99', '1000', '20', '2x0', '500']) + r.pick([' OK', ' OK', ' Not \xe9', ' ', '', ' a\tb']);
  s += end();
  const usual = r.chance(0.6);
  for (let i = r.below(r.chance(0.05) ? 50 : 6); i > 0; i--) s += (usual ? r.pick(FIELDS.slice(0, 9).concat(FIELDS.slice(10, 14))) : r.pick(FIELDS))(r) + end();
  s += end();
  // a body that fits the head, most times
  if (/^content-length: ?3\r/im.test(s) && r.chance(0.8)) s += 'abc'; else if (/^content-length: ?5\r/im.test(s) && r.chance(0.8)) s += 'abcde'; else if (/chunked/i.test(s) && r.chance(0.8)) s += r.pick(BODIES.slice(4, 7)); else if (r.chance(0.3)) s += r.pick(BODIES);
  if (r.chance(0.05)) { const i = r.below(s.length); s = s.slice(0, i) + String.fromCharCode(r.below(256)) + s.slice(i + (r.chance(0.5) ? 1 : 0)); }
  if (r.chance(0.03)) s = r.pick(['\r\n', '\n', ' ']) + s;
  return s;
}

function make(seed) {
  const r = random(seed), request = r.chance(0.7);
  let text = '';
  for (let i = r.chance(0.5) ? 1 : 1 + r.below(4); i > 0; i--) text += message(r, request);
  if (r.chance(0.05)) text = text.slice(0, r.below(text.length));
  return { request, text, skip: !request && r.chance(0.2) ? 1 : 0, pairs: r.pick([0, 0, 0, 4, 2000]), max: r.chance(0.05) ? 40 + r.below(100) : 0, lenient: r.chance(0.15) ? r.below(512) : 0, cuts: [1 + r.below(8), 1 + r.below(text.length || 1)] };
}

/** Everything that the parser says of the text, given in pieces that end at `cuts`. */
function parse(HTTPParser, c, cuts) {
  const p = new HTTPParser(), log = [];
  let body = '', headers = [], url = '';
  const flush = () => { if (body !== '') { log.push(['body', body]); body = ''; } };
  p.initialize(c.request ? HTTPParser.REQUEST : HTTPParser.RESPONSE, {}, c.max, c.lenient);
  p.maxHeaderPairs = c.pairs;
  p[HTTPParser.kOnHeaders | 0] = (h, u) => { headers.push(...h); url += u; };
  p[HTTPParser.kOnHeadersComplete | 0] = (major, minor, h, method, u, status, reason, upgrade, keep) => {
    flush();
    log.push(['head', major, minor, headers.concat(h ?? []), method, url + (u ?? ''), status, reason, upgrade, keep]);
    headers = []; url = '';
    return c.skip;
  };
  p[HTTPParser.kOnBody | 0] = (b) => { body += b.toString('latin1'); };
  p[HTTPParser.kOnMessageComplete | 0] = () => { flush(); if (headers.length) log.push(['trailers', headers]); headers = []; url = ''; log.push(['done']); };
  const data = Buffer.from(c.text, 'latin1'), at = [0, ...cuts.filter((x) => x < data.length).sort((a, b) => a - b), data.length];
  let failed = false;
  for (let i = 0; i + 1 < at.length && !failed; i++) {
    if (at[i] === at[i + 1]) continue;
    const n = p.execute(data.subarray(at[i], at[i + 1]));
    if (n instanceof Error) { flush(); log.push(['error', n.code, n.reason, at[i] + n.bytesParsed]); failed = true; } else if (n !== at[i + 1] - at[i]) { flush(); log.push(['stop', at[i] + n]); failed = true; }
  }
  if (!failed) { const e = p.finish(); flush(); if (e instanceof Error) log.push(['error at the end', e.code, e.reason]); }
  p.close();
  return JSON.stringify(log);
}

if (process.argv[2] === '--run') {
  const HTTPParser = createRequire(import.meta.url)('_http_common').HTTPParser, [from, count] = process.argv.slice(3).map(Number), out = [];
  for (let i = from; i < from + count; i++) { const c = make(i); out.push([parse(HTTPParser, c, []), parse(HTTPParser, c, c.cuts)]); }
  process.stdout.write(JSON.stringify(out));
} else {
  const o = { count: 20000, seed: Date.now() % 1e9, bin: path.resolve(path.dirname(self), '../bode'), node: process.execPath, show: 5 };
  for (let i = 2; i < process.argv.length; i += 2) {
    const k = process.argv[i].slice(2);
    if (!(k in o)) { console.error(`unknown option ${process.argv[i]}`); process.exit(2); }
    o[k] = typeof o[k] === 'number' ? +process.argv[i + 1] : process.argv[i + 1];
  }
  let pieces = 0, node = 0, plain = 0, shown = 0;
  for (let from = o.seed; from < o.seed + o.count; from += 5000) {
    const n = Math.min(5000, o.seed + o.count - from);
    const [ours, theirs] = [o.bin, o.node].map((bin) => {
      const r = spawnSync(bin, ['--no-warnings', self, '--run', from, n], { encoding: 'utf8', maxBuffer: 1 << 30 });
      if (r.status !== 0) { console.error(`${bin} failed at seed ${from}: ${r.signal ?? r.status}\n${r.stderr.slice(0, 2000)}`); process.exit(1); }
      return JSON.parse(r.stdout);
    });
    for (let i = 0; i < n; i++) {
      const [a, b] = ours[i], [c, d] = theirs[i], split = a !== b && c === d, differ = a !== c || b !== d;
      if (!a.includes('"error')) plain++;
      if (split) pieces++;
      if (differ) node++;
      if ((split || differ) && shown++ < o.show) console.log(`seed ${from + i}: ${JSON.stringify(make(from + i))}\n  whole      ${a.slice(0, 600)}\n  pieces     ${b.slice(0, 600)}\n  Node       ${c.slice(0, 600)}\n  in pieces  ${d.slice(0, 600)}`);
    }
  }
  console.log(`${o.count} texts from seed ${o.seed}, ${plain} without errors: ${pieces} where whole and pieces differ and Node's do not, ${node} that differ from Node`);
  process.exit(pieces + node > 0 ? 1 : 0);
}
