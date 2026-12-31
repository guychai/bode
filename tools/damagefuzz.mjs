#!/usr/bin/env node
// Differential fuzzing of all that reads bytes or texts from outside, against Node: what was made properly is damaged a little (bits turned, bytes and pieces lost, doubled,
// moved, lengths made huge) and given to the function that reads it. It has to say the same as Node, and must never end the process, hang or fill the memory.
//
//   node tools/damagefuzz.mjs [--only KIND] and the options of tools/fuzz_cases.mjs
//
// KIND is one of: message (v8.deserialize), wasm, inflate, brotli, zstd, decode (TextDecoder and Buffer), json, url, date, temporal, locale, small (MIME types, .env, arguments, source maps).
import v8 from 'node:v8';
import zlib from 'node:zlib';
import { Random, compare, option } from './fuzz_cases.mjs';

const only = option('--only', '');

// ---- damage
const EVIL = [0, 1, 0x7f, 0x80, 0xff, 0xfe, 0x40];
function damageBytes(r, bytes) {
  let b = Buffer.from(bytes);
  for (let n = r.int(4); n > 0 && b.length; n--) {
    const at = r.int(b.length), len = 1 + r.int(6);
    b = r.of([
      () => { b[at] ^= 1 << r.int(8); return b; }, () => { b[at] = r.of(EVIL); return b; }, () => { b[at] = r.int(256); return b; },
      () => Buffer.concat([b.subarray(0, at), b.subarray(at + len)]), () => Buffer.concat([b.subarray(0, at + len), b.subarray(at)]), () => b.subarray(0, at),
      () => Buffer.concat([b.subarray(0, at), Buffer.from(Array.from({ length: len }, () => r.of([...EVIL, r.int(256)]))), b.subarray(at)]),
      () => Buffer.concat([b.subarray(0, at), Buffer.from([0xff, 0xff, 0xff, 0xff, r.of([0x0f, 0x07, 0x7f])]), b.subarray(at + 1)]),
    ])();
  }
  return b;
}
function damageText(r, text, pieces) {
  for (let n = r.int(4); n > 0; n--) {
    const at = r.int(text.length + 1), len = 1 + r.int(3), piece = r.of(pieces);
    text = r.of([() => text.slice(0, at) + text.slice(at + len), () => text.slice(0, at) + piece + text.slice(at), () => text.slice(0, at) + piece + text.slice(at + len), () => text.slice(0, at) + text.slice(at - len < 0 ? 0 : at - len),
      () => text.slice(0, at) + r.of(['\0', ' ', '\u00a0', '\ud800', '\u{1f600}', '\n', '\\', '%', '9'.repeat(20)]) + text.slice(at)])();
  }
  return text;
}
const b64 = (b) => `Buffer.from('${Buffer.from(b).toString('base64')}', 'base64')`;

// ---- v8.serialize
/** An error without places of this machine in it. */
const bare = (e) => { e.stack = `${e}\n    at here`; return e; };
function value(r, depth = 0) {
  const small = [() => r.int(100), () => -r.int(2 ** 31), () => r.next() * 1e10, () => NaN, () => -0, () => undefined, () => null, () => true, () => false, () => 'text', () => '\u0416\ud800', () => '', () => 10n ** BigInt(r.int(60)), () => -(2n ** 64n)];
  if (depth > 3 || r.chance(0.35)) return r.of(small)();
  const more = () => value(r, depth + 1), n = r.int(4), many = () => Array.from({ length: n }, more);
  return r.of([many, many, () => { const a = many(); delete a[1]; a.length += r.int(3); return a; }, () => Object.assign(many(), { extra: more() }), () => Object.fromEntries(many().map((v, i) => [r.of(['a', 'b', '1', '__proto__', 'x' + i, '-1', '4294967295']), v])),
    () => new Map(many().map((v) => [more(), v])), () => new Set(many()), () => new Date(r.int(1e12)), () => new Date(NaN), () => /a[b]/gi, () => bare(new Error('no', { cause: more() })), () => bare(new RangeError('far')), () => Object(1n), () => Object('s'), () => Object(false), () => Object(5),
    () => new Uint8Array(n), () => new Float64Array(n), () => Buffer.from('bytes'), () => new DataView(new ArrayBuffer(8), 2, 3), () => new ArrayBuffer(n), () => new Uint16Array(new ArrayBuffer(8, { maxByteLength: 16 })), () => { const o = { n: more() }; o.self = o; return [o, o]; }])();
}
/** As v8.serialize(), but typed arrays are written as V8 itself does it, not as Node's. */
const plain = (v) => { const s = new v8.Serializer(); s.writeHeader(); s.writeValue(v); return s.releaseBuffer(); };
function message(r) {
  const v = value(r), own = r.chance(0.5), b = damageBytes(r, own ? v8.serialize(v) : plain(v));
  if (r.chance(0.1) && b.length > 1) b[1] = r.int(17);
  return own ? `r(() => v8.deserialize(${b64(b)}));` : `const d = new v8.Deserializer(${b64(b)}); ${r.chance(0.3) ? 'd.transferArrayBuffer(0, new ArrayBuffer(8)); ' : ''}if (!r(() => d.readHeader())) return; r(() => d.readValue()); ${r.of(['', 'r(() => d.readUint32());', 'r(() => d.readUint64());', 'r(() => d.readDouble());', 'r(() => d.readRawBytes(3));', 'r(() => d.readRawBytes(2 ** 40));', 'r(() => d.getWireFormatVersion());', 'r(() => d.readValue());'])}`;
}

// ---- WebAssembly
const leb = (n) => { const out = []; do { const b = n % 128; n = Math.floor(n / 128); out.push(n ? b | 128 : b); } while (n); return out; };
const vec = (l) => [...leb(l.length), ...l.flat()], section = (id, body) => [id, ...leb(body.length), ...body], text = (t) => { const b = [...Buffer.from(t)]; return [...leb(b.length), ...b]; };
const TYPES = [0x7f, 0x7e, 0x7d, 0x7c, 0x7b, 0x70, 0x6f], constant = { 0x7f: [0x41, 5], 0x7e: [0x42, 7], 0x7d: [0x43, 0, 0, 128, 63], 0x7c: [0x44, 0, 0, 0, 0, 0, 0, 240, 63], 0x7b: [0xfd, 12, ...Array(16).fill(1)], 0x70: [0xd0, 0x70], 0x6f: [0xd0, 0x6f] };
function code(r, locals, results) {
  const out = [], i32 = () => out.push(0x41, r.int(64));
  for (let n = r.int(7); n > 0; n--) {
    r.of([() => { i32(); i32(); out.push(r.of([0x6a, 0x6b, 0x6c, 0x71, 0x46, 0x48, 0x74]), 0x1a); }, () => { i32(); out.push(r.of([0x28, 0x2d, 0x2f]), r.int(3), ...leb(r.int(300)), 0x1a); }, () => { i32(); i32(); out.push(0x36, 2, r.int(20)); },
      () => out.push(0x02, 0x40, 0x41, 0, 0x0d, 0, 0x0b), () => out.push(0x03, 0x40, 0x0b), () => { i32(); out.push(0x04, 0x7f, 0x41, 1, 0x05, 0x41, 2, 0x0b, 0x1a); }, () => { if (locals) out.push(0x20, r.int(locals), 0x1a); }, () => out.push(0x10, r.int(2), 0x1a),
      () => out.push(0x3f, 0, 0x40, 0, 0x1a), () => { i32(); out.push(0x02, 0x40, 0x41, 0, 0x0e, 2, 0, 0, 0, 0x0b, 0x1a); }, () => { i32(); i32(); i32(); out.push(0xfc, r.of([10, 11]), 0, ...(out.at(-2) === 10 ? [0] : [])); }, () => out.push(0x23, 0, 0x1a), () => { i32(); out.push(0xfd, 17, 0x1a); },
      () => out.push(0x1f, 0x40, 1, 2, 0, 0x0b), () => { out.push(0xd2, 0, 0x1a); }, () => { i32(); out.push(0x11, 0, 0); }])();
  }
  for (const t of results) out.push(...constant[t]);
  return [...out, 0x0b];
}
function wasm(r) {
  const some = (n) => Array.from({ length: r.int(n + 1) }, () => r.of(TYPES)), results = [r.chance(0.7) ? [0x7f] : some(2), some(2)], params = [[], some(3)];
  const functions = 1 + r.int(3), kinds = [0, ...Array.from({ length: functions - 1 }, () => r.int(2))], parts = [];
  const custom = () => { if (r.chance(0.15)) parts.push(section(0, [...text(r.of(['name', 'x', 'producers', 'dylink.0'])), ...(r.chance(0.5) ? [1, 3, 1, 0, 0] : [])])); };
  parts.push(section(1, vec(params.map((p, i) => [0x60, ...vec(p.map((x) => [x])), ...vec(results[i].map((x) => [x]))])))); custom();
  parts.push(section(3, vec(kinds.map((k) => [k]))), section(4, vec([[0x70, r.int(2), 2, 5]]).map((x) => x)), section(5, vec([[1, 1, 3]]))); custom();
  if (r.chance(0.3)) parts.push(section(13, vec([[0, 0]])));
  parts.push(section(6, vec([[0x7f, r.int(2), 0x41, 3, 0x0b]])), section(7, vec([[...text('f'), 0, 0], [...text('memory'), 2, 0], ...(r.chance(0.3) ? [[...text('g'), 3, 0]] : [])]))); custom();
  parts.push(section(9, vec([[0, 0x41, 0, 0x0b, 1, 0]])));
  if (r.chance(0.5)) parts.push(section(12, leb(1)));
  parts.push(section(10, vec(kinds.map((k) => { const l = r.int(3), body = [...(l ? [1, l, 0x7f] : [0]), ...code(r, params[k].length + l, results[k])]; return [...leb(body.length), ...body]; }))));
  parts.push(section(11, vec([[0, 0x41, 1, 0x0b, ...text('data')]]))); custom();
  const b = damageBytes(r, [0, 97, 115, 109, 1, 0, 0, 0, ...parts.flat()]);
  // (what V8 says is wrong, and where, is its own affair; what counts is whether it is)
  return `const b = ${b64(b)}, ok = WebAssembly.validate(b); say(ok); try { const m = new WebAssembly.Module(b); say(WebAssembly.Module.exports(m), WebAssembly.Module.imports(m), WebAssembly.Module.customSections(m, 'x').length); const i = new WebAssembly.Instance(m, {}); say(Object.keys(i.exports)); } catch (e) { say(e.name); }`;
}

// ---- compressed streams
const contents = (r) => r.of([() => Buffer.from('hello hello hello hello'), () => Buffer.alloc(r.int(5000), 'ab'), () => Buffer.from(Array.from({ length: r.int(400) }, () => r.int(256))), () => Buffer.from(Array.from({ length: r.int(3000) }, () => 97 + r.int(4))), () => Buffer.alloc(0)])();
const sum = `const sum = (b) => b.length + ':' + zlib.crc32(b);`, late = (f) => `const early = ${/Zstd|Brotli/.test(f)}; const p = new Promise((done) => { const s = zlib.${f}; let n = 0; s.on('data', (d) => { n += d.length; }).on('error', (e) => { say(early ? 0 : n, e.code, e.errno, e.message); done(); }).on('end', () => { say('end', n, s.bytesWritten); done(); });`;
function streams(r, made, read, stream) {
  const b = damageBytes(r, made), options = r.of(['', ', { finishFlush: zlib.constants.Z_SYNC_FLUSH }', ', { maxOutputLength: 50 }', ', { chunkSize: 64 }', ', { info: true }']);
  if (r.chance(0.6)) return `${sum} const v = (() => { try { return zlib.${read}(${b64(b)}${stream.includes('Inflate') || stream.includes('unzip') || !options.includes('finishFlush') ? options : ''}); } catch (e) { say(e); } })(); if (v) say(sum(v.buffer ?? v));`;
  const at = r.int(b.length + 1);
  return `${late(`${stream}()`)} s.write(${b64(b.subarray(0, at))}); s.end(${b64(b.subarray(at))}); }); return p;`;
}
const inflate = (r) => {
  const level = { level: r.int(10), strategy: r.int(5), memLevel: 1 + r.int(9) }, c = contents(r), k = r.int(4);
  const made = [zlib.deflateSync, zlib.gzipSync, zlib.deflateRawSync, zlib.gzipSync][k](c, level), joined = k === 1 && r.chance(0.3) ? Buffer.concat([made, made]) : made;
  return streams(r, joined, ['inflateSync', 'gunzipSync', 'inflateRawSync', 'unzipSync'][k], ['createInflate', 'createGunzip', 'createInflateRaw', 'createUnzip'][k]);
};
const brotli = (r) => streams(r, zlib.brotliCompressSync(contents(r), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: r.int(12), [zlib.constants.BROTLI_PARAM_LGWIN]: 10 + r.int(13) } }), 'brotliDecompressSync', 'createBrotliDecompress');
const zstd = (r) => streams(r, zlib.zstdCompressSync(contents(r), { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 + r.int(19), [zlib.constants.ZSTD_c_checksumFlag]: r.int(2) } }), 'zstdDecompressSync', 'createZstdDecompress');

// ---- texts
const LABELS = ['utf-8', 'utf-16le', 'utf-16be', 'latin1', 'windows-1251', 'gb18030', 'gbk', 'big5', 'euc-jp', 'iso-2022-jp', 'shift_jis', 'euc-kr', 'ibm866', 'koi8-u', 'x-mac-cyrillic', 'macintosh', 'windows-874', 'iso-8859-16', 'x-user-defined', 'replacement', 'hz-gb-2312', ' UTF-8 ', 'utf-7'];
const TEXTS = ['h\u00e9llo \u20ac \u{1f600}', '\u65e5\u672c\u8a9e', '\ufeffbom', 'plain ascii text that is longer than sixteen'];
function decode(r) {
  const label = r.of(LABELS), wild = () => Buffer.from(Array.from({ length: r.int(24) }, () => r.of([r.int(256), 0x1b, 0x24, 0x42, 0x28, 0x81, 0x30, 0x8e, 0x8f, 0xfe, 0xff, 0xed, 0xa0, 0xf0, 0x90, 0xc0, 0xe0, 65])));
  const b = r.chance(0.5) ? wild() : damageBytes(r, Buffer.from(r.of(TEXTS), r.of(['utf8', 'utf16le', 'latin1']))), at = r.int(b.length + 1);
  if (r.chance(0.7)) return `const b = ${b64(b)}, d = (() => { try { return new TextDecoder(${JSON.stringify(label)}, { fatal: ${r.chance(0.4)}, ignoreBOM: ${r.chance(0.4)} }); } catch (e) { say(e); } })(); if (d) { say(d.encoding); r(() => d.decode(b)); r(() => d.decode(b.subarray(0, ${at}), { stream: true })); r(() => d.decode(b.subarray(${at}))); }`;
  const e = r.of(['utf8', 'utf16le', 'latin1', 'ascii', 'hex', 'base64', 'base64url']);
  return `const b = ${b64(b)}, S = new (require('string_decoder').StringDecoder)('${e}'); r(() => b.toString('${e}', ${r.int(5)}, ${r.int(30)})); r(() => S.write(b.subarray(0, ${at})) + '|' + S.write(b.subarray(${at})) + '|' + S.end()); r(() => Buffer.from(${JSON.stringify(damageText(r, b.toString(e), ['=', '-', '_', '+', '/', 'z', ' ']))}, '${e}')); r(() => require('buffer').isUtf8(b)); r(() => require('buffer').transcode(b, '${r.of(['utf8', 'latin1', 'ucs2', 'ascii'])}', '${r.of(['utf8', 'latin1', 'ucs2', 'ascii'])}'));`;
}
const J = (t) => JSON.stringify(t);
function json(r) {
  let v; try { v = JSON.stringify(value(r), (k, x) => (typeof x === 'bigint' ? Number(x) : x), r.of([0, 1, '\t'])); } catch {}
  const t = damageText(r, v ?? '[1.5e3, "a\\u0041", {"__proto__": null, "a": [true, false]}]', ['{', '}', '[', ']', ',', ':', '"', '\\u', '\\x', '-', '.', 'e', '+', '0', '01', 'nul', 'true', "'", '/**/', '\t', '\u2028']);
  return `r(() => JSON.parse(${J(t)})); ${r.chance(0.3) ? `r(() => JSON.parse(${J(t)}, function (k, v, c) { say(k, c?.source); return v; }));` : ''}`;
}
const URLS = ['https://user:pa%20ss@example.com:8080/a/b/../c?x=1&y=2#frag', 'http://[2001:db8::1:0]:80/', 'http://0x7f.1/', 'file:///C|/a/../b', 'data:text/plain,hello', 'http://m\u00fcnchen.de/\u00fc?\u00fc#\u00fc', 'blob:https://a.b/c', '//host/path', '../x', 'http://1.2.3.4.5/', 'http://xn--mnchen-3ya.de', 'ws://a.b:443', 'javascript:alert(1)', 'http://a\u3002b/', 'non-special://h/p?q'];
function url(r) {
  const p = ['/', '\\', ':', '@', '#', '?', '%', '%zz', '%00', '[', ']', '::', '..', '%2e', '.', '0x', '09', '256', '\t', '\u00ad', '\u200d', '\u0130', '\u1e9e', 'xn--', '-', '|', '^', '<', '65536', '\u{1f600}', '&', '=', '+'], t = damageText(r, r.of(URLS), p);
  const set = r.chance(0.4) ? `r(() => { u.${r.of(['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'username', 'password'])} = ${J(damageText(r, r.of(['a.b:81', 'http:', '/x/y', '80', '?q', '#h', '[::1]']), p))}; return u.href; });` : '';
  return `const u = r(() => { const u = new URL(${J(t)}${r.chance(0.4) ? `, ${J(r.of(URLS))}` : ''}); say(u.href, u.host, u.origin, u.pathname, [...u.searchParams]); return u; }); ${set ? `if (u) ${set}` : ''} ${r.chance(0.3) ? `r(() => require('url').parse(${J(t)})); r(() => require('url').domainToASCII(${J(t.slice(0, 40))})); r(() => require('url').domainToUnicode(${J(t.slice(0, 40))}));` : ''} ${r.chance(0.3) ? `r(() => require('url').fileURLToPath(${J(t)}));` : ''} ${r.chance(0.3) ? `r(() => require('querystring').parse(${J(t)}));` : ''} ${r.chance(0.2) ? `r(() => new URLPattern(${J(t)})); ` : ''}`;
}
const DATES = ['2024-02-29T12:34:56.789Z', '2024-02-29', '2024', '+012024-01-01T00:00:00Z', 'Thu, 01 Jan 1970 00:00:00 GMT', 'Jan 1 2000 10:00 PM EST', '1/2/2003 4:05', 'Tue Mar 01 2022 10:00:00 GMT+0100 (CET)', '2024-06-01T24:00:00', '20240601', '12:30', '2000-1-1', 'Sat 5 Feb 99 (comment (nested)) 11:22:33.444 +0530', '-000001-01-01T00:00Z'];
const date = (r) => `const t = ${J(damageText(r, r.of(DATES), ['-', '/', ':', '.', ' ', 'T', 'Z', '+', '(', ')', 'AM', 'pm', 'GMT', 'UTC', 'PST', 'Feb', 'Mon', '0', '1', '24', '60', '99', ',', '00']))}; r(() => Date.parse(t));`;
const PLAIN = { Instant: ['2024-02-29T12:34:56.123456789+05:30[Asia/Calcutta]'], ZonedDateTime: ['2024-03-31T02:30:00[Europe/Berlin]', '2024-10-27T02:30+01:00[Europe/Berlin][u-ca=gregory]'], PlainDate: ['2024-02-29', '2024-02-29[u-ca=hebrew]', '20240229'], PlainDateTime: ['2024-02-29T12:34:56.5', '2024-02-29 12:34'], PlainTime: ['12:34:56.789', 'T1234', '123456'], PlainYearMonth: ['2024-02', '202402', '2024-02-01[u-ca=chinese]'], PlainMonthDay: ['02-29', '--0229', '2024-02-29'], Duration: ['P1Y2M3W4DT5H6M7.89S', '-PT1.5H', 'PT0.000000001S'] };
function temporal(r) {
  const k = r.of(Object.keys(PLAIN)), t = damageText(r, r.of(PLAIN[r.chance(0.8) ? k : r.of(Object.keys(PLAIN))]), ['-', '+', ':', '.', ',', 'T', 'Z', 'z', 't', '[', ']', '[!', '[u-ca=iso8601]', '[!foo=bar]', '60', '24', '0', '00', '\u2212', ' ', 'W', 'P', 'Y', 'M', '-00:00', '271821', '999999999999']);
  const then = { Instant: ["round('day')", "toZonedDateTimeISO('America/New_York').toString()"], ZonedDateTime: ["round({ smallestUnit: 'hour', roundingMode: 'halfEven' }).toString()", 'startOfDay().toString()', 'hoursInDay', "add({ months: 1, hours: 25 }).toString()", "getTimeZoneTransition('next')?.toString()"], PlainDate: ["add({ months: 13, days: 40 }).toString()", "until('2000-01-31', { largestUnit: 'year' }).toString()", 'weekOfYear', 'daysInMonth'], PlainDateTime: ["round({ smallestUnit: 'minute', roundingIncrement: 15 }).toString()", "since('1999-12-31T23:59', { largestUnit: 'month' }).toString()"], PlainTime: ["add('PT25H').toString()", "round('minute').toString()"], PlainYearMonth: ["add({ months: 25 }).toString()", 'daysInYear'], PlainMonthDay: ['toPlainDate({ year: 2023 }).toString()'], Duration: ["round({ largestUnit: 'day', smallestUnit: 'second' }).toString()", "total({ unit: 'hour', relativeTo: '2024-03-10[America/New_York]' })", "round({ largestUnit: 'year', relativeTo: '2024-02-29' }).toString()", 'negated().toString()'] };
  return `const t = ${J(t)}, v = r(() => { const v = Temporal.${k}.from(t); say(v.toString()); return v; }); if (v) r(() => v.${r.of(then[k])});`;
}
const TAGS = ['en-US', 'de-DE-u-co-phonebk', 'zh-Hant-TW', 'sr-Latn-RS', 'en-t-jp', 'x-private', 'i-klingon', 'sl-rozaj-biske-1994', 'ar-u-nu-latn-ca-islamic', 'en-u-kn-true-kf-upper'];
function locale(r) {
  const t = J(damageText(r, r.of(TAGS), ['-', '_', 'u', 'x', 'a', '1', '12', '1234', 'latn', 'DE', '419', '-u-', '-t-', '\u0130', 'en-']));
  return r.of([() => `r(() => Intl.getCanonicalLocales(${t}));`, () => `r(() => { const l = new Intl.Locale(${t}); say(l.baseName, l.language, l.script, l.region, l.calendar, l.numberingSystem, l.collation, l.numeric); return l.maximize().toString() + ' ' + l.minimize(); });`, () => `r(() => new Intl.NumberFormat(${t}, { style: 'currency', currency: ${J(damageText(r, 'EUR', ['e', '1', ' ', '\u0131']))} }).format(1234.5));`,
    () => `r(() => new Intl.NumberFormat(${t}).format(${J(damageText(r, r.of(['12345678901234567890.123', '-0', '1e30', '0x1f', 'Infinity']), ['-', '.', 'e', '0', '_', 'x', ' ']))}));`, () => `r(() => new Intl.DateTimeFormat(${t}, { timeZone: ${J(damageText(r, r.of(['Europe/Berlin', 'UTC', '+05:30', 'America/New_York', 'Etc/GMT+5']), ['/', '+', '-', ':', '0', 'a', 'Z', '_']))}, dateStyle: 'short' }).resolvedOptions().timeZone);`,
    () => `r(() => (5).toLocaleString(${t}, { style: 'unit', unit: ${J(damageText(r, r.of(['kilometer-per-hour', 'liter', 'byte']), ['-', 'per', '-per-', 'kilo']))} }));`])();
}
function small(r) {
  return r.of([() => `r(() => { const m = new (require('util').MIMEType)(${J(damageText(r, 'text/plain; charset="utf-8"; a=b\\c', ['/', ';', '=', '"', '\\', ' ', ',', '\u00e9']))}); return String(m) + '|' + m.essence + '|' + [...m.params]; });`,
    () => `r(() => require('util').parseEnv(${J(damageText(r, 'A=1\nexport B="x\\ny" # c\nC=\'a\nb\'\n#D=1\nE=`t`\n F = g h \n', ['=', '"', "'", '`', '#', '\n', '\r\n', 'export ', '\\n', '$']))}));`,
    () => `const { SourceMap } = require('module'), m = r(() => new SourceMap({ version: 3, file: 'o', sources: ['a', 'b'], names: ['n'], mappings: ${J(damageText(r, 'AAAA,IAAM,GAAG;AACA,CCAAA,EAAE,IAAI;;;gBCAC,SAASD', [',', ';', 'A', 'g', 'gggggggggggggggg', '+', '/', '=', 'D']))} })); if (m) { r(() => m.findEntry(${r.int(4)}, ${r.int(30)})); r(() => m.findOrigin(${r.int(4)}, ${r.int(30)})); }`,
    () => `r(() => require('util').parseArgs({ args: ${J(damageText(r, '-a --b=c -xyz --no-d e -- f --g', ['-', '--', '=', ' ', 'n', '--no-', '\u00e9']).split(' '))}, strict: ${r.chance(0.5)}, allowPositionals: true, allowNegative: ${r.chance(0.5)}, tokens: true, options: { a: { type: 'boolean', short: 'a' }, b: { type: 'string' }, x: { type: 'string', short: 'x', multiple: true }, d: { type: 'boolean' } } }));`,
    () => `r(() => require('util').stripVTControlCharacters(${J(damageText(r, '\x1b[31mred\x1b[0m \x1b]8;;http://a\x07link\x1b]8;;\x07', ['\x1b', '[', ';', '1', 'm', '\x9b', '\x07', '\\']))}));`,
    () => { const t = J(damageText(r, r.of(['192.168.0.1', '2001:db8::1', '::ffff:1.2.3.4', 'fe80::1%eth0']), ['.', ':', '::', '0', '256', '%', 'g', '/', ' '])); return `const net = require('net'); r(() => net.isIP(${t})); r(() => new net.SocketAddress({ address: ${t}, family: ${t}.includes(':') ? 'ipv6' : 'ipv4' }).address); r(() => { const b = new net.BlockList(); b.addSubnet(${t}, ${r.int(40)}, ${t}.includes(':') ? 'ipv6' : 'ipv4'); return b.rules; });`; },
    () => { const t = J(damageText(r, r.of(['/a/b/../c.txt', '..//x/./', 'C:\\a\\..\\b', '\\\\srv\\share\\x', '/**/*.js', 'a[!b-d]?']), ['/', '\\', '..', '.', ':', '*', '**', '[', ']', '?', '{a,b}', '!', '@(a|b)'])); return `const p = require('path'); for (const q of [p.posix, p.win32]) { r(() => [q.normalize(${t}), q.dirname(${t}), q.basename(${t}), q.extname(${t}), q.resolve('/r', ${t}).slice(-20), q.relative('/a', q.join('/', ${t})), q.isAbsolute(${t})]); r(() => q.parse(${t})); r(() => q.matchesGlob('/a/b/c.js', ${t})); }`; }])();
}

const KINDS = { message, wasm, inflate, brotli, zstd, decode, json, url, date, temporal, locale, small };
/** Texts of Temporal that V8 takes against the standard: any last character in the name of a zone. See "Strings" under "Temporal" in docs/ARCHITECTURE.md. */
const stays = (source, node, bode) => (/Temporal\.\w+\.from\(/.test(source) && /\[!?[A-Za-z._][^\]=]*[^\]=\w.+-]\]/.test(source) && !node.startsWith('"!"') && /^"!" RangeError<Temporal error: (Invalid IANA|Expected) time zone character after '\/'\.>$/.test(bode) ? 'the last character of a zone' : undefined);
const chosen = Object.keys(KINDS).filter((k) => !only || only.split(',').includes(k));
await compare({
  name: 'damagefuzz', head: "globalThis.v8 = require('node:v8'); globalThis.zlib = require('node:zlib');",
  stays,
  sources: (seed, cases) => { const r = new Random(seed); return Array.from({ length: cases }, () => KINDS[r.of(chosen)](r)); },
});
