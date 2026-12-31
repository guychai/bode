#!/usr/bin/env node
// Looks for functions whose time grows with the square of their input, or faster: a small text of a stranger then holds a server up for minutes. Each function that takes texts or bytes from
// outside gets the same piece over and over, between a beginning and an end that fit it, first a few times and then four times as many, until it takes long enough to measure. The same is done
// in Node: what is slow there too, in the same way, is not listed unless --all is given. Regular expressions that go back and forth are left out: they are slow by what they say.
//
//   node tools/costfuzz.mjs [--only TEXT] [--all] [--bin ./bode] [--jobs 2] [--pieces N] [--shard I/N]
//
// --pieces: so many random pieces for each function besides those that are written down (default 12), from --seed.
import { spawn } from 'node:child_process';
import path from 'node:path';

const args = process.argv.slice(2), option = (name, or) => { const i = args.indexOf(name); return i < 0 ? or : args[i + 1]; };
const root = path.resolve(import.meta.dirname, '..'), bode = path.resolve(option('--bin', path.join(root, 'bode'))), only = option('--only', ''), jobs = Number(option('--jobs', 2)), part = option('--shard', '0/1').split('/').map(Number);

const PROGRAM = String.raw`
const url = require('node:url'), qs = require('node:querystring'), util = require('node:util'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto'), v8 = require('node:v8');
const { Duplex } = require('node:stream');
const PIECES = ' |a|A|0|9|.|,|;|:|/|\\|?|#|&|=|%|%41|%zz|+|-|_|*|(|)|[|]|{|}|<|>|"|\'|\n|\r\n|\t|\0|\u00e9|\u20ac|\ud83d\ude00|\ud800|$|$&|@|!|^|~|||\x1b[1m|../|./|a=b&|a[]=1&|a: b\r\n|"a",|"a":1,|[[|{"a":|\\u0041|<!--|//|/*|xn--|a.|1e|0x|\u0301|\u202e|--a|-a |A=b\n|#a\n|"\n|\u1100|I\u0307'.split('|');
const text = (more) => ({ units: PIECES, ...more }), b = (s) => Buffer.from(s);
const quiet = (f) => { try { return f(); } catch { return undefined; } };
const parser = (kind) => (s) => new Promise((done) => {
  const http = require('node:http');
  const line = new Duplex({ read() {}, write(x, e, cb) { cb(); } });
  if (kind === 'request') { const server = http.createServer({ maxHeaderSize: 1 << 30 }, (q, r) => { q.on('error', () => {}); q.resume(); q.on('end', () => { r.end(); done(); }); }); server.on('clientError', () => done()); server.emit('connection', line); line.on('error', () => done()); }
  else { const q = http.request({ createConnection: () => line, maxHeaderSize: 1 << 30 }, (r) => { r.on('error', () => done()); r.resume(); r.on('end', done); }); q.on('error', () => done()); q.end(); }
  line.push(Buffer.from(s, 'latin1')); line.push(null); setTimeout(done, 3000).unref();
});
/** What is done with a text; before and after stand around the pieces; units are pieces, if not all of them. */
// (what makes functions calls them too: only then is code made for them)
const DO = {
  url: { f: (s) => new URL(s), before: ['http://a/', 'http://', 'http://a/?', 'http://a/#', 'file:///', 'a:', 'http://a@', 'http://[', 'http://a:', 'http://1.'], after: ['', '@b/'] },
  urlSet: { f: (s) => { const u = new URL('http://a/b'); u.pathname = s; u.search = s; u.hash = s; u.host = s; u.username = s; return u.href; } },
  searchParams: { f: (s) => { const p = new URLSearchParams(s); p.sort(); p.delete('a'); p.append('a', '1'); p.set('b', '2'); return String(p); }, before: ['', 'a=', 'b&'] },
  oldUrl: { f: (s) => url.format(url.parse(s)), before: ['http://', 'http://a/', '//', 'javascript:', ''], after: ['', '@b/c'] },
  resolve: { f: (s) => url.resolve('http://a/b/c', s) }, query: { f: (s) => qs.stringify(qs.parse(s, '&', '=', { maxKeys: 0 })) }, unescape: { f: (s) => [quiet(() => decodeURIComponent(s)), quiet(() => decodeURI(s)), unescape(s), qs.unescape(s)] },
  escape: { f: (s) => [quiet(() => encodeURIComponent(s)), escape(s), qs.escape(s.toWellFormed())] }, domain: { f: (s) => [url.domainToASCII(s), url.domainToUnicode(s)], before: ['', 'xn--'] },
  fileUrl: { f: (s) => url.fileURLToPath(url.pathToFileURL(s)), before: ['/'] }, json: { f: (s) => JSON.parse(s), before: ['', '[', '{', '"', '[1,'], after: ['', ']', '"', '1]', '"":1}'] },
  jsonOut: { f: (s) => JSON.stringify({ [s]: s, b: [...s.slice(0, 1e5)] }) }, env: { f: (s) => util.parseEnv(s), before: ['', 'A=', 'A="', 'A=\''], after: ['', '"', '\nB=1'] },
  args: { f: (s) => util.parseArgs({ args: s.split(' '), strict: false, allowPositionals: true }) }, normalize: { f: (s) => [path.posix.normalize(s), path.win32.normalize(s), path.posix.resolve('/a', s), path.win32.resolve('C:\\', s), path.posix.relative('/a/b', s), path.win32.relative('C:\\a', s), path.parse(s), path.win32.parse(s)], before: ['', '/', '//', '\\\\?\\'] },
  glob: { f: (s) => path.matchesGlob('a/b/c.js', s), units: ['a', '/', '?', '[a]', '!', '../', './', '\\', 'a/', '[', '{a}', '**/'] }, globbed: { f: (s) => [path.matchesGlob(s, '*b'), path.matchesGlob(s, '**/b')] },
  base64: { f: (s) => [Buffer.from(s, 'base64').toString('base64url'), Buffer.from(s, 'hex').toString('hex'), quiet(() => atob(s)), quiet(() => btoa(s))] },
  buffer: { f: (s) => { const x = Buffer.from(s); return [x.indexOf(s.slice(1)), x.lastIndexOf('a'), x.toString('latin1'), x.toString('utf16le'), x.toString(), x.equals(Buffer.from(s, 'latin1')), x.includes('b')]; } },
  decoder: { f: (s) => { const d = new TextDecoder(), x = Buffer.from(s, 'latin1'); let o = ''; for (let i = 0; i < x.length; i += 64) o += d.decode(x.subarray(i, i + 64), { stream: true }); return [o, new TextDecoder('gb18030').decode(x), new TextDecoder('shift_jis').decode(x), new TextDecoder('utf-16le').decode(x)]; } },
  strings: { f: (s) => [s.split(''), s.split('a'), s.replaceAll('a', 'bc'), s.replace(/a/g, '$&$&'), s.trim(), s.toUpperCase(), s.toLowerCase(), s.normalize('NFD'), s.normalize('NFKC'), s.isWellFormed(), s.indexOf(s.slice(1)), s.lastIndexOf('ab'), s.localeCompare(s + 'a'), s.padEnd(s.length * 2, 'ab'), s.at(-1), [...s].length] },
  search: { f: (s) => [s.indexOf('b'), s.includes(s.slice(0, s.length >> 1) + 'b'), s.lastIndexOf(s.slice(0, s.length >> 1) + 'b'), s.split(s.slice(0, s.length >> 1) + 'b'), Buffer.from(s).indexOf(s.slice(0, s.length >> 1) + 'b')] },
  filled: { f: (s) => { const n = s.length, a = new Array(2 * n + 1), b = [], c = []; for (let low = 1, high = 2; low < n; low = high, high *= 2) { for (let i = low; i < high; i++) a[n + i] = b[n + i] = i; for (let i = 1 - high; i <= -low; i++) a[n + i] = b[n + i] = i; } for (let i = n; i >= 0; i--) c[i] = i; return [a.length, b.length, c.length]; }, units: ['a'] },
  build: { f: (s) => { let o = ''; for (const c of s) o = c + o + c; let q = ''; for (let i = 0; i < s.length; i += 7) q += s.slice(i, i + 7); return [o.charCodeAt(5), q === s, o.length]; } },
  upper: { f: (s) => [s.toLocaleUpperCase('tr'), s.toLocaleLowerCase('lt'), s.toLowerCase()], before: ['', 'I', 'A'], after: ['', '\u0301', '\u03a3'] },
  foundWords: { f: (s) => { const x = new Intl.Segmenter('en', { granularity: 'word' }).segment(s.slice(0, 1 << 18)); return [[...x].length, x.containing(s.length >> 1)]; }, units: ['漢', '人民', '共和国是', 'ひ', 'ア', 'コンピューター', 'ｶﾞ', '㍿', '々', 'ー', 'ก', 'ไทย', 'ๆ', 'ฯ', 'ลาว', 'ລາວ', 'ໆ', 'ខ្មែរ', 'ៗ', 'ក', 'မြန်မာ', 'က', '့', 'ᦀ', '한국', 'aก', '1漢'] },
  collate: { f: (s) => [['en'], ['bo'], ['en', { numeric: true }], ['zh', { sensitivity: 'case' }], ['fr-CA', { ignorePunctuation: true }], ['de', { usage: 'search' }]].map((o) => { const { compare } = new Intl.Collator(...o); return [compare(s + 'a', s + 'b'), compare(s, s + '\u0301'), compare('a' + s, 'A' + s), compare(s.normalize('NFD') + 'a', s + 'a'), [s, s + 'b', s + 'a'].sort(compare).length]; }), units: ['a', 'A', '0', '12', '\u0301', '\u0f71', '\u0f72', '\u0f71\u0f72\u0f74', '\u0fb2', '\u0323', '\u0308', '\u00e9', 'l\u00b7', '\u30fc', '\u30ab', '\u304b\u3099', '\u4e2d', '\uac01', '\u1100', '\u0e40', '-', '\0', '\ufdd0', '\ufffe', '\ud800', 'c', 'dzs', '\u0438\u0306'], before: ['', 'a', '\u0f71', '\u30ab', '1'] },
  segments: { f: (s) => [...new Intl.Segmenter('en').segment(s.slice(0, 1 << 17))].length }, words: { f: (s) => [...new Intl.Segmenter('en', { granularity: 'word' }).segment(s.slice(0, 1 << 17))].length }, sentences: { f: (s) => [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(s.slice(0, 1 << 17))].length },
  number: { f: (s) => [Number(s), parseFloat(s), parseInt(s), quiet(() => BigInt(s))], units: ['0', '9', ' ', '1', '.', '_', 'f'], before: ['', '0x', '1e', '0.', '-'], after: ['', '1', 'e5'] },
  date: { f: (s) => [Date.parse(s), quiet(() => Temporal.PlainDateTime.from(s)), quiet(() => Temporal.Duration.from(s)), quiet(() => Temporal.TimeZone)], before: ['', '2020-01-01T00:00', 'P1', '2020-01-01['], after: ['', 'Z', ']'] },
  tag: { f: (s) => [quiet(() => Intl.getCanonicalLocales(s)), quiet(() => new Intl.Locale(s))], units: ['a', '-', '-abc', '-a-bcd', '-x-a', '0', '-12345', '-u-ca-b'], before: ['', 'en', 'en-u', 'en-t'] },
  inspect: { f: (s) => [util.inspect(s), util.inspect([s, { [s]: s }]), util.format(s, 1, 2), util.stripVTControlCharacters(s), util.format('%s', s)] }, diff: { f: (s) => util.diff(s.slice(0, 2000), s.slice(1, 2001)) },
  mime: { f: (s) => String(new util.MIMEType(s)), before: ['a/b', 'a/b;', 'a/b;c=', 'a/b;c="', ''], after: ['', '"'] }, headers: { f: (s) => [...new Headers({ a: s })] }, tooMany: { f: (s) => { const h = new Headers(); for (const c of s.slice(0, 1 << 17)) quiet(() => h.append('a' + (h.n = (h.n ?? 0) + 1), c)); return [...h].length; } },
  source: { f: (s) => new Function(s), before: ['', 'a', '(', '[', '"', '/*', 'x = ' ], after: ['', ')', '"', 'a'] }, regexp: { f: (s) => new RegExp(s), before: ['', '(', '['], after: ['', ')', ']'] }, regexpV: { f: (s) => new RegExp(s, 'v'), before: ['', '['], after: ['', ']'] },
  // no text has what these need at last, which one look at it tells: without that they would try all ways, twice as many for each unit more
  hopeless: { f: (s) => [/(a+)+\u0100/.test(s), /(\w|\w\w)+\u{1f600}/u.test(s), /^(([a-z])+.)+\u0410([a-z])+$/i.test(s), s.replace(/(a+)+(?:x\u0100|\u0101+)/g, '')], units: ['a', 'ab', 'a ', '0', 'A'] },
  matches: { f: (s) => [s.match(/a/g), s.match(/^a|b$/gm), /a$/.test(s), /[^ ]b/.test(s), s.replace(/[ab]/gi, 'x')] }, request: { f: parser('request'), before: ['GET / HTTP/1.1\r\nHost: a\r\n', 'GET /', 'POST / HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n', 'GET / HTTP/1.1\r\nHost: a\r\nb: '], after: ['', '\r\n\r\n', ' HTTP/1.1\r\nHost: a\r\n\r\n'], units: ['a', 'a: b\r\n', ' ', '\r\n', '1\r\na\r\n', ',', 'a,', '\t', '1;a=b\r\na\r\n', 'GET / HTTP/1.1\r\nHost: a\r\n\r\n', 'cookie: a\r\n', '%'] },
  response: { f: parser('response'), before: ['HTTP/1.1 200 OK\r\n', 'HTTP/1.1 200 ', 'HTTP/1.1 200 OK\r\na: ', 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'], after: ['', '\r\n\r\n', '0\r\n\r\n'], units: ['a', 'a: b\r\n', ' ', 'set-cookie: a\r\n', '1\r\na\r\n', 'HTTP/1.1 100 Continue\r\n\r\n', '\r\n'] },
  form: { f: (s) => new Response(s, { headers: { 'content-type': 'multipart/form-data; boundary=x' } }).formData(), before: ['--x\r\n', '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n', '--x\r\nContent-Disposition: form-data; name="'], after: ['', '\r\n--x--\r\n', '"\r\n\r\na\r\n--x--\r\n'], units: ['a', '\r\n', '-', '--', '\r\n--', '\r\n--y', '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nb\r\n', '"', 'a: b\r\n', ' '] },
  urlForm: { f: (s) => new Response(s, { headers: { 'content-type': 'application/x-www-form-urlencoded' } }).formData() }, dataUrl: { f: (s) => fetch(s).then((r) => r.text()), before: ['data:,', 'data:', 'data:;base64,', 'data:text/plain;a='], after: ['', ',a'] },
  events: { f: async (s) => { const { EventEmitter } = require('node:events'); const e = new EventEmitter(); e.setMaxListeners(0); const n = Math.min(s.length, 1 << 15), l = Array.from({ length: n }, () => () => {}); for (const f of l) e.on('a', f); e.emit('a'); e.removeAllListeners(); }, units: ['a'] },
  inflate: { f: (s) => { const x = zlib.deflateRawSync(s); return [zlib.inflateRawSync(x), zlib.gunzipSync(zlib.gzipSync(s, { level: 9 })), quiet(() => zlib.brotliDecompressSync(zlib.brotliCompressSync(s, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })))]; } },
  zstd: { f: (s) => zlib.zstdDecompressSync(zlib.zstdCompressSync(s)) }, gunzips: { f: (s) => { const one = zlib.gzipSync('a'), n = Math.min(s.length >> 3, 1 << 15); return zlib.gunzipSync(Buffer.concat(Array.from({ length: n }, () => one))); }, units: ['a'] },
  pem: { f: (s) => [quiet(() => crypto.createPublicKey(s)), quiet(() => new crypto.X509Certificate(s))], before: ['', '-----BEGIN PUBLIC KEY-----\n', '-----BEGIN CERTIFICATE-----\n'], after: ['', '\n-----END PUBLIC KEY-----\n', '\n-----END CERTIFICATE-----\n'], units: ['a', '\n', 'MIIB\n', ' ', '-', '-----BEGIN ', '-----BEGIN PUBLIC KEY-----\n', 'a: b\n', 'MAAw'] },
  der: { f: (s) => { const x = Buffer.from(s, 'latin1'); return [quiet(() => crypto.createPublicKey({ key: x, format: 'der', type: 'spki' })), quiet(() => new crypto.X509Certificate(x)), quiet(() => crypto.createPrivateKey({ key: x, format: 'der', type: 'pkcs8' }))]; }, units: ['0\x80', '\x30\x84\x01\x00\x00\x00', '\x05\x00', '\0', '\x31\x02\x30\x00', '\x06\x01\x81'] },
  jwk: { f: (s) => quiet(() => crypto.createPublicKey({ key: { kty: 'RSA', n: s, e: 'AQAB' }, format: 'jwk' })), units: ['a', '_', '=', 'A'] }, clone: { f: (s) => structuredClone({ s, m: new Map([...s.slice(0, 1e5)].map((c, i) => [i, c])), a: [...s.slice(0, 1e5)] }) },
  deserialize: { f: (s) => v8.deserialize(Buffer.concat([Buffer.from([255, 15]), Buffer.from(s, 'latin1')])), units: ['o', 'A\x01', '\x00', ';', '\'', 'I\x02', '"\x01a', 'a\x01', '^\x00', 'o{\x00'] },
  sql: { f: (s) => { const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(':memory:'); try { return d.prepare(s).get(); } finally { d.close(); } }, before: ['select ', 'select 1 where ', 'select \'', '', '/*'], after: ['', '1', '\'', '*/ select 1'], units: ['(', '1,', '1 or ', '-', ' ', 'a', 'not ', '1+', '\'\'', '--\n', '1||', 'case when 1 then ', '~'] },
  cookies: { f: (s) => new (require('node:util').MIMEParams)(), units: ['a'] }, identity: { f: (s) => require('node:tls').checkServerIdentity('a.b.c', { subject: { CN: 'a' }, subjectaltname: s }), before: ['', 'DNS:a', 'DNS:"'], units: ['DNS:a, ', '"', ', ', 'a', 'IP Address:1.1.1.1, ', '\\', '*.'] },
  ip: { f: (s) => [require('node:net').isIP(s), require('node:net').isIPv6(s)], units: [':', '1', '1:', '.', '0', '%', 'f'] }, vm: { f: (s) => new (require('node:vm').Script)(s), units: ['a;', '(', 'if(a)', 'a?', 'a=>', 'function f(){}', 'var a;', 'let ', 'a:', '!', 'a+', 'a.', 'a,', '[', '{', '\x60', 'case ', 'a?.', 'async ', '//\n', 'x=>{', '@'], after: ['', '1', ')', '}'] },
  chain: { f: (s) => new Function('a', s + '1')(), before: ['', 'a=', 'if(0)', 'return ', 'a+'], units: ['1&&', '0||', 'a&&', 'a||', '1&&a||', 'a??', '1??', '1+', 'a+', '"a"+', 'a*', 'a,', '1,', 'a?1:', '0?1:', 'a=', 'a.b&&', '!0&&', '!', '- ', 'a=>', 'if(a);else ', 'a();', '1;', '{}', 'a[0]=', '(a)&&', '(1)&&'], after: [''] },
  many: { f: (s) => new Function(Array.from({ length: Math.min(s.length, 1 << 16) }, (_, i) => 'let a' + i + '=' + i + ';').join('') + 'return () => a1')(), units: ['a'] }, functions: { f: (s) => new Function(Array.from({ length: Math.min(s.length, 1 << 15) }, (_, i) => 'function a' + i + '(){ return a' + (i >> 1) + '; }').join(''))(), units: ['a'] },
  labels: { f: (s) => new Function(Array.from({ length: Math.min(s.length >> 2, 1 << 12) }, (_, i) => 'l' + i + ':').join('') + ';')(), units: ['a'] }, properties: { f: (s) => { const o = {}; const n = Math.min(s.length, 1 << 17); for (let i = 0; i < n; i++) o['k' + i] = i; for (let i = 0; i < n; i += 2) delete o['k' + i]; return Object.keys(o).length; }, units: ['a'] },
  shifts: { f: (s) => { const a = [...s.slice(0, 1 << 17)]; let n = 0; while (a.length) { n += a.shift().length; } return n; }, units: ['a'] }, privates: { f: (s) => new Function('class A {' + Array.from({ length: Math.min(s.length, 1 << 15) }, (_, i) => '#a' + i + ';').join('') + '}')(), units: ['a'] },
  objects: { f: (s) => Object.fromEntries([...s.slice(0, 1 << 17)].map((c, i) => [i * 1000 + 'x', c])), units: ['a'] }, hashed: { f: (s) => new Map(Array.from({ length: Math.min(s.length, 1 << 17) }, (_, i) => [i * 65536, i])).size, units: ['a'] },
  css: { f: (s) => util.styleText('red', s) }, h2: { f: (s) => new Promise((done) => { const http2 = require('node:http2'); const n = Math.min(s.length >> 4, 1 << 13), server = http2.createServer({ maxHeaderListPairs: 1 << 20, maxHeaderSize: 1 << 24, settings: { maxHeaderListSize: 1 << 24 } }); server.on('stream', (t) => { t.respond(); t.end(); }); server.listen(0, () => { const c = http2.connect('http://localhost:' + server.address().port, { maxSendHeaderBlockLength: 1 << 24 }), h = {}; for (let i = 0; i < n; i++) h['a' + i] = 'b'; const end = () => { c.destroy(); server.close(); done(); }; c.on('error', end); const q = c.request(h); q.on('error', end); q.on('close', end); q.resume(); q.end(); }); }), units: ['a'] },
};
const { only, seed, extra, from, part } = JSON.parse(process.argv[1]);
let number = 0;
let state = seed; const int = (n) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor(state / 4294967296 * n); };
const list = [];
for (const [name, d] of Object.entries(DO)) {
  if ((only && !name.includes(only)) || number++ % part[1] !== part[0] % part[1]) continue;
  const units = d.units ?? PIECES, before = d.before ?? [''], after = d.after ?? [''], seen = new Set(), add = (...x) => { const k = JSON.stringify(x); if (!seen.has(k)) { seen.add(k); list.push([name, ...x]); } };
  for (const u of units) if (u) add(before[0], u, after[0]);
  for (const p of before) for (const u of [units[0], units[1], 'a'].filter((x) => x && units.includes(x))) for (const q of after) add(p, u, q);
  for (let i = 0; i < extra && units.length > 1; i++) add(before[int(before.length)], int(2) ? units[int(units.length)] || 'a' : units[int(units.length)] + units[int(units.length)] || 'a', after[int(after.length)]);
}
(async () => {
  for (let k = from; k < list.length; k++) {
    const [name, p, u, q] = list[k], { f } = DO[name], took = [];
    process.stdout.write('@' + k + '\t' + JSON.stringify(list[k]) + '\n');
    for (let n = 1000; n * u.length <= 1 << 20; n *= 4) {
      const s = p + u.repeat(n) + q, t = performance.now();
      try { await f(s); } catch {}
      const ms = performance.now() - t;
      took.push([n, ms]);
      process.stdout.write('=' + k + '\t' + n + '\t' + ms.toFixed(1) + '\n');
      if (ms > 400) break;
    }
  }
})();
process.on('uncaughtException', () => {}); process.on('unhandledRejection', () => {});
`;

/** What each case takes: a list of [n, ms], where the last can be [n, Infinity] for one that was stopped. */
async function measure(bin) {
  const cases = new Map();
  for (let from = 0; ;) {
    let at = -1, stopped = false, err = '';
    const code = await new Promise((done) => {
      const child = spawn(bin, ['--no-warnings', '--stack-size=900', '-e', PROGRAM, JSON.stringify({ only, part, seed: Number(option('--seed', 1)), extra: Number(option('--pieces', 12)), from })], { stdio: ['ignore', 'pipe', 'pipe'] });
      let left = '', timer;
      const wait = () => { clearTimeout(timer); timer = setTimeout(() => { stopped = true; child.kill('SIGKILL'); }, 8000); };
      wait();
      child.stderr.setEncoding('utf8').on('data', (t) => { err = (err + t).slice(-400); });
      child.stdout.setEncoding('utf8').on('data', (t) => {
        wait(); left += t; const lines = left.split('\n'); left = lines.pop();
        for (const l of lines) { const [k, a, b] = l.slice(1).split('\t'); at = Number(k); if (l[0] === '@') cases.set(at, { name: a, took: [] }); else cases.get(at).took.push([Number(a), Number(b)]); }
      });
      child.on('close', (c, signal) => { clearTimeout(timer); done(signal ?? c); });
    });
    if (at < 0) { console.error(`${bin} does not start: ${err}`); process.exit(2); }
    if (code === 0 && !stopped) return cases;
    const c = cases.get(at), last = c.took.at(-1);
    c.took.push([last ? last[0] * 4 : 1000, Infinity]);
    c.end = stopped ? 'stopped after 8 s' : `ended with ${code}: ${err.trim().split('\n').at(-1)}`;
    from = at + 1;
  }
}
/** Whether the time grew much faster than the text over the last two steps: 16 times as much is in proportion, 256 times is the square. */
const growth = (took, n) => { const i = took.findLastIndex((x) => x[0] === n); return i < 2 ? 0 : took[i][1] / Math.max(took[i - 2][1], 1); };
const grows = ({ took }) => { const last = took.at(-1)?.[1] ?? 0; return last === Infinity || (last > 500 && growth(took, took.at(-1)[0]) > 50); };
const tell = ({ took, end }) => took.slice(-3).map(([n, ms]) => `${n}: ${ms === Infinity ? '?' : ms} ms`).join(', ') + (end ? ` (${end})` : '');

const started = Date.now();
const [node, own] = jobs > 1 ? await Promise.all([measure(process.execPath), measure(bode)]) : [await measure(process.execPath), await measure(bode)];
let bad = 0;
for (const [k, c] of own) {
  const d = node.get(k);
  if (!grows(c)) continue;
  const n = c.took.at(-1)[0], there = d?.took.find((x) => x[0] === n)?.[1] ?? (d?.took.at(-1)?.[1] ?? 0) * (n / (d?.took.at(-1)?.[0] ?? n)) ** 2;
  if (!args.includes('--all') && there * 4 > (c.took.at(-1)[1] === Infinity ? 8000 : c.took.at(-1)[1])) continue;
  // slower, but by the same measure
  if (!args.includes('--all') && c.took.at(-1)[1] !== Infinity && growth(d?.took ?? [], n) > 25 && growth(c.took, n) < 128) continue;
  bad++;
  console.log(`${c.name}\n  Node: ${d ? tell(d) : 'not run'}\n  bode: ${tell(c)}`);
}
if (args.includes('--times')) for (const [name, ms] of Object.entries([...own.values()].reduce((o, c) => { const n = JSON.parse(c.name)[0]; o[n] = (o[n] ?? 0) + c.took.reduce((a, x) => a + (x[1] === Infinity ? 8000 : x[1]), 0); return o; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`${name}: ${(ms / 1000).toFixed(1)} s`);
console.log(`${own.size} cases in ${Math.round((Date.now() - started) / 1000)} s, ${bad} ${bad === 1 ? 'grows' : 'grow'} too fast`);
process.exitCode = bad ? 1 : 0;
