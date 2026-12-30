#!/usr/bin/env node
// URLs, host names and query strings made of random pieces: bode and Node have to give the same for `URL`, `URLSearchParams`, `node:url` and `node:querystring`.
//
//   node tools/urlfuzz.mjs [--count N] [--seed N] [--bin PATH] [--node PATH] [--show N]
//
// --count  how many texts of each kind (default 5000)
//
// Left out is what Node does by chance: `querystring.parse` with separators of several characters that are there in part, and with escapes that another character cuts in two; `URLSearchParams`
// with characters beyond ASCII beside escapes that are no UTF-8, where it takes the low byte of each.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import querystring from 'node:querystring';
import url from 'node:url';

const args = process.argv.slice(2), option = (name, value) => { const i = args.indexOf(name); return i === -1 ? value : args[i + 1]; };
const count = Number(option('--count', 5000)), seed = Number(option('--seed', 1)), show = Number(option('--show', 10));

function* results() {
  let s = Math.imul(seed, 0x9E3779B1) | 0;
  const bits = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  const below = (n) => bits() % n, one = (list) => list[below(list.length)], some = (list, most) => Array.from({ length: below(most + 1) }, () => one(list)).join('');
  const tried = (f) => { try { return f(); } catch (e) { return `${e.name} ${e.code}: ${e.message}`; } };
  const shown = (value) => JSON.stringify(value, (k, v) => (v === undefined ? 'undefined' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : v));
  const line = (what, given, f) => `${what} ${shown(given)}: ${shown(tried(f))}`;

  const queries = ['a', 'b', '&', '&&', '=', '==', '+', '%', '%2', '%20', '%41', '%c3%a9', '%C3', '%zz', 'é', '漢', '\u{1F600}', '\ud800', '__proto__', 'x', '1', ';', ':', ' ', '', "'", '~', '\0', '#', '?', '/'];
  const hosts = ['a', 'b', 'Z', '0', '9', '-', '.', 'xn--', 'é', 'É', 'ü', 'ß', 'ı', 'İ', '漢', '字', 'が', 'か\u3099', '\u0301', 'а', 'Б', 'й', 'и\u0306', 'א', 'ב', 'ا', 'ب', '١', '۱', '\u200d', '\u200c', 'क', '्', 'ष', '한', 'ᄒ', 'ᅡ', 'ᆫ', '하',
    '。', '．', '\u00ad', '\u{1F600}', 'ﬁ', 'K', 'Å', '\ud800', '\u{20000}', '丽', 'ª', 'ẞ', '\u0378', '_', 'ls8h', 'bcher-kva', 'fa-hia', 'mgba', '4gbrim', '99999999', '-0', '0x', '127', '%41', '%c3%a9', '[::1]', ':', '256'];
  const rest = ['.', '..', '/', '//', 'a', '%2e', '?', '#', '\\', ':', 'é', '%41', ' ', '\t', '\n', 'c:', 'C|', '|', '@', 'x=1', '&', '+', '"', '<', '>', '`', '{', '}', '^', '\u{1F600}', '\ud800', "'", '\0', 'file:', 'http:', 'javascript:', '80', '%'];
  const bases = ['http://a.b', 'http://a.b/', 'http://u:p@é.fr:81/x/y', 'http://c/x/../z?q=1#h', 'https://a.b:443/%41/./b', 'file:///x/y', 'file://host/c:/x', 'other:opaque', 'other:/a/b', 'other://h:80/a/b?c', 'blob:http://a.b/c', 'mailto:a@b.c', 'javascript:a'];
  const parts = (u) => [u.href, u.origin, u.protocol, u.username, u.password, u.host, u.hostname, u.port, u.pathname, u.search, u.hash];

  for (let i = 0; i < count; i++) {
    const text = some(queries, 12);
    const how = one([[], [';'], ['&', ':'], ['&', '=', { maxKeys: below(5) }], ['&', '=', { decodeURIComponent: (x) => { if (x.includes('%z')) throw new Error('no'); return `<${x}>`; } }]]);
    if (!/%[0-9a-f]([^0-9a-f]|$)/i.test(text)) yield line('querystring.parse', [text, ...how], () => Object.entries(querystring.parse(text, ...how)));
    const value = () => one([some(queries, 4), 1, NaN, 1.5, Infinity, true, null, undefined, 10n, {}, '', [], [some(queries, 3), 2], ['']]);
    const object = Object.fromEntries(Array.from({ length: below(5) }, () => [some(queries, 3), value()]));
    const written = one([[], [';'], ['', ':'], [undefined, undefined, {}], ['&', '=', { encodeURIComponent: (x) => `<${x}>` }]]);
    yield line('querystring.stringify', [object, ...written], () => querystring.stringify(object, ...written));
    yield line('querystring.escape', text, () => [querystring.escape(text), tried(() => querystring.unescape(text)), querystring.unescapeBuffer(text).toString('hex')]);
    if (!/[^\0-\x7f]/.test(text) || tried(() => typeof decodeURIComponent(text)) === 'string') yield line('URLSearchParams', text, () => {
      const p = new URLSearchParams(text), key = one([...p.keys(), 'a']), out = [[...p], String(p), p.size, p.get(key), p.getAll(key), p.has(key, 'b')];
      p.append('é', text);
      p.set(key, 'x y');
      p.sort();
      out.push(String(p));
      p.delete(key);
      return [...out, String(p), String(new URLSearchParams(object)), String(new URLSearchParams([[text, key]]))];
    });

    const host = Array.from({ length: 1 + below(6) }, () => one(hosts)).join('');
    yield line('host', host, () => [url.domainToASCII(host), url.domainToUnicode(host), tried(() => new URL(`http://${host}/x`).href), tried(() => new URL(`other://${host}/x`).href), tried(() => url.parse(`http://${host}/x`).href)]);

    const base = one(bases), more = some(rest, 6);
    yield line('URL', [more, base], () => { const u = new URL(more, base); return [...parts(u), [...u.searchParams], URL.canParse(more), tried(() => ({ ...url.urlToHttpOptions(u), __proto__: null })), url.format(u, { auth: below(2) === 0, fragment: false, unicode: true })]; });
    yield line('set', [base, more], () => ['href', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'].map((name) => { const u = new URL(base); return tried(() => { u[name] = more; return u.href; }); }));
    yield line('url.resolve', [base, more], () => [url.resolve(base, more), tried(() => url.resolve(more, base))]);
    yield line('url.parse', more, () => [url.parse(more), tried(() => url.parse(more, true, true)), url.parse(base + more, below(2) === 0)]);
    const piece = () => one([undefined, undefined, null, '', some(rest, 3)]);
    const made = { protocol: one([undefined, 'http', 'http:', 'file', 'x:', '']), slashes: one([undefined, true, false]), auth: piece(), host: piece(), hostname: one([undefined, 'a.b', '::1']), port: one([undefined, 80, '81']), pathname: piece(), search: piece(), query: one([undefined, null, 'a', object]), hash: piece() };
    yield line('url.format', made, () => url.format(made));
    for (const windows of [false, true]) {
      yield line('fileURLToPath', [more, windows], () => [tried(() => url.fileURLToPath(`file:///${more}`, { windows })), tried(() => url.fileURLToPath(`file://${host}/c:/${more}`, { windows })), tried(() => url.fileURLToPathBuffer(`file:///c:/${more}`, { windows }).toString('hex'))]);
      yield line('pathToFileURL', [more, windows], () => [tried(() => url.pathToFileURL(more, { windows }).href), tried(() => url.pathToFileURL(`\\\\${host}\\${more}`, { windows }).href), url.pathToFileURL(`/x/${more}`, { windows }).href]);
    }
  }
}

if (args.includes('--results')) {
  let out = '';
  for (const text of results()) { out += `${text}\n`; if (out.length > 1e6) { process.stdout.write(out); out = ''; } }
  process.stdout.write(out);
} else {
  const own = fileURLToPath(import.meta.url), bode = path.resolve(option('--bin', './bode'));
  const [right, got] = [option('--node', process.execPath), bode].map((bin) => {
    const r = spawnSync(bin, ['--no-deprecation', own, '--results', '--count', String(count), '--seed', String(seed)], { encoding: 'utf8', maxBuffer: 2 ** 30 });
    if (r.status !== 0) { console.error(`${bin} stopped with ${r.status ?? r.signal}: ${r.stderr.slice(-2000)}`); process.exit(1); }
    return r.stdout.split('\n');
  });
  const wrong = [];
  for (let i = 0; i < Math.max(right.length, got.length); i++) if (right[i] !== got[i]) wrong.push([right[i], got[i]]);
  for (const [a, b] of wrong.slice(0, show)) console.log(`Node: ${a}\nbode: ${b}\n`);
  console.log(`${right.length - 1} results, ${wrong.length} differ (--seed ${seed})`);
  process.exitCode = wrong.length === 0 ? 0 : 1;
}
