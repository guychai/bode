#!/usr/bin/env node
// Runs the examples in Node's documentation (third_party/node/doc/api) with Node and with bode, and names those that end differently.
//
//   node tools/doctest.mjs [PAGE | PAGE#N ...] [--bin PATH] [--jobs N] [--shard I/N] [--show] [--node] [--out FILE] [--from FILE ...]
//
// Each example, `fs#12` for the 12th block of code in fs.md, gets a folder of its own with files of the names that the documentation uses, in bubblewrap, without
// the network: names like example.org lead to a server that this program runs in there, which also asks whatever port an example listens on. An example that
// does not end is stopped. Blocks that call `node` in a shell, and what is shown of the REPL, run too. Node runs each twice: what it prints differently itself does
// not count. Pieces that lack a variable get the module of their page as globals, and then the block above them that declares it.
// --show prints what differs, --node also what Node printed for all. --from FILE compares what --out wrote once more, without running anything. What differs and stays is in tests/docs/stays.txt, with the reason.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import { builtinModules, createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { setTimeout as sleep } from 'node:timers/promises';

if (process.argv[2] === '--inside') { await inside(); process.exit(0); }

const ROOT = path.resolve(import.meta.dirname, '..'), DOCS = path.join(ROOT, 'third_party/node/doc/api'), STAYS = path.join(ROOT, 'tests/docs/stays.txt');
const NODE = fs.realpathSync(process.execPath);
const o = { bin: path.join(ROOT, 'bode'), jobs: 2 }, wanted = [];
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (['--show', '--node'].includes(a[i])) o[a[i].slice(2)] = true;
  else if (['--bin', '--out'].includes(a[i])) o[a[i].slice(2)] = path.resolve(a[++i]);
  else if (a[i] === '--from') { o.from = []; while (a[i + 1]?.endsWith('.json')) o.from.push(path.resolve(a[++i])); }
  else if (a[i] === '--jobs') o.jobs = Number(a[++i]);
  else if (a[i] === '--shard') o.shard = a[++i].split('/').map(Number);
  else if (a[i].startsWith('--')) { console.error(`unknown option ${a[i]}`); process.exit(2); }
  else wanted.push(a[i]);
}
if (!fs.existsSync(DOCS)) { console.error('no documentation: run tools/fetch_node_tests.sh'); process.exit(2); }

// ---- the examples

/** Options without which the examples of a page do nothing. */
const FLAGS = {
  bench: ['--experimental-bench'], dtls: ['--experimental-dtls'], quic: ['--experimental-quic'], vfs: ['--experimental-vfs'], ffi: ['--experimental-ffi'], stream_iter: ['--experimental-stream-iter'],
  inspector: ['--experimental-network-inspection', '--experimental-storage-inspection'], vm: ['--experimental-vm-modules'], 'test': ['--experimental-test-module-mocks'],
};
/** Left out: they show how to call something that has no end, or that is about another system. */
const code = new Set(['js', 'mjs', 'cjs', 'ts']), shells = new Set(['bash', 'console']);

/** All blocks of code of a page: { id, lang, text, section, line }. */
function blocksOf(page) {
  const lines = fs.readFileSync(path.join(DOCS, `${page}.md`), 'utf8').split('\n'), out = [];
  let section = '';
  for (let i = 0; i < lines.length; i++) {
    if (/^#{1,6} /.test(lines[i])) section = lines[i];
    const open = /^( *)```(\w*)/.exec(lines[i]);
    if (open === null) continue;
    const text = [], line = i + 1;
    while (!lines[++i].startsWith(`${open[1]}\`\`\``)) text.push(lines[i].slice(open[1].length));
    out.push({ id: `${page}#${out.length + 1}`, page, lang: open[2], text: `${text.join('\n')}\n`, section, line });
  }
  return out;
}
/** A name of a file in the first line of a block, as `// lib/a.js`. */
const nameIn = (text) => /^(?:\/\/|#|\/\*)\s*(?:File: )?`?((?:\.\/|\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:js|mjs|cjs|ts|json|mts|cts))`?(?:\s|$)/.exec(text)?.[1];
/** The program of a shell block, or undefined if it calls no `node`, or other programs that are not there. */
function shellOf(text, lang) {
  let lines = text.split('\n');
  if (lang === 'console' || lines.some((l) => l.startsWith('$ '))) {
    const at = [];
    for (let i = 0; i < lines.length; i++) if (lines[i].startsWith('$ ')) { let l = lines[i].slice(2); while (l.endsWith('\\')) l += `\n${lines[++i] ?? ''}`; at.push(l); }
    lines = at;
  }
  const script = lines.join('\n').replaceAll('./node ', 'node ');
  return /\bnode\b/.test(script) && !/\b(?:npx|npm|node-gyp|codemod|rlwrap|sudo|codesign|make|dirname|perl)\b|<\w+>|\/path\/to\/node/.test(script) ? script : undefined;
}
/** What is typed at a prompt in a block. */
function typedIn(text) {
  const typed = [];
  for (const l of text.split('\n')) { const m = /^(?:> ?|\.\.\. ?|\| )(.*)$/.exec(l); if (m) typed.push(m[1]); }
  return typed.length > 0 && /^> ?/m.test(text) ? `${typed.join('\n')}\n` : undefined;
}
const plain = (name) => ({ [name]: `console.log(${JSON.stringify(name)}, process.argv.slice(2), process.execArgv);\n` });
/** What each example is: { id, files, command, stdin }. */
function examplesOf(page) {
  const blocks = blocksOf(page), out = [];
  for (const [n, b] of blocks.entries()) {
    const flags = [...FLAGS[page] ?? [], ...(/^\/\/ Flags: (.*)$/m.exec(b.text)?.[1].split(' ') ?? [])], files = {};
    // the files that the same section names
    for (const other of blocks) { const name = other !== b && other.section === b.section && nameIn(other.text); if (name && !name.startsWith('/')) files[name] ??= other.text.replace(/^\/\/.*\.json.*\n/, ''); }
    if (code.has(b.lang)) {
      const name = nameIn(b.text), file = name && !name.startsWith('/') && !name.endsWith('.json') ? name : `example.${b.lang}`;
      if (name?.endsWith('.json')) continue;
      out.push({ ...b, files: { ...files, [file]: b.text }, main: file, command: ['node', ...flags, file], before: blocks.slice(0, n).filter((p) => p.lang === b.lang || p.lang === 'js').reverse() });
    } else if (shells.has(b.lang)) {
      const typed = typedIn(b.text), script = shellOf(b.text, b.lang);
      if (typed !== undefined && !/inspect|debug>/.test(b.text)) out.push({ ...b, files, command: ['node', ...flags, '-i'], stdin: typed });
      else if (script !== undefined) {
        for (const p of blocks.slice(0, n).reverse()) if (p.section === b.section && code.has(p.lang) && nameIn(p.text) === undefined) { for (const f of script.match(/[\w.-]+\.[mc]?js\b/g) ?? []) files[f] ??= p.text; break; }
        for (const f of script.match(/(?:[\w.-]+\/)*[\w.-]+\.[mc]?js\b/g) ?? []) if (!f.startsWith('/')) Object.assign(files, { ...plain(f), ...files });
        out.push({ ...b, files, command: ['sh', '-c', script] });
      }
    }
  }
  return out;
}

// ---- running them

const HOME = path.join(os.tmpdir(), `doctest-${process.pid}`);
fs.mkdirSync(HOME, { recursive: true });
process.on('exit', () => fs.rmSync(HOME, { recursive: true, force: true }));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));
const HOSTS = ['example.org', 'example.com', 'www.example.com', 'nodejs.org', 'www.google.com', 'encrypted.google.com', 'api.example.com', 'sub.example.com', 'internal.example.com', 'test.example.org', 'openjsf.org', 'a.example.com', 'b.example.com', 'registry.npmjs.org', 'iana.org', 'www.iana.org'];
const etc = { passwd: 'root:x:0:0:root:/root:/bin/sh\ntest:x:1000:1000:test:/home/test:/bin/sh\n', group: 'root:x:0:\ntest:x:1000:\n', 'nsswitch.conf': 'passwd: files\ngroup: files\nhosts: files dns\n', 'resolv.conf': 'nameserver 127.0.0.1\n',
  hosts: `127.0.0.1 localhost test ${HOSTS.join(' ')}\n::1 localhost ip6-localhost\n` };
fs.mkdirSync(path.join(HOME, 'etc'));
for (const [name, text] of Object.entries(etc)) fs.writeFileSync(path.join(HOME, 'etc', name), text);
{
  const names = ['localhost', ...HOSTS].map((h) => `DNS:${h}`).join(','), made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=localhost', '-addext', `subjectAltName=${names},IP:127.0.0.1`,
    '-keyout', path.join(HOME, 'key.pem'), '-out', path.join(HOME, 'cert.pem')], { stdio: 'pipe' });
  if (made.status !== 0) { console.error(`openssl: ${made.stderr ?? made.error}`); process.exit(2); }
}

function sandbox(exe) {
  const a = ['--unshare-all', '--die-with-parent', '--new-session', '--uid', '1000', '--gid', '1000', '--hostname', 'test', '--clearenv', '--cap-add', 'CAP_NET_BIND_SERVICE',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--ro-bind', '/usr', '/usr', '--tmpfs', '/work', '--dir', '/home/test'];
  for (const d of ['bin', 'sbin', 'lib', 'lib64']) if (fs.existsSync(`/${d}`)) a.push('--symlink', `usr/${d}`, `/${d}`);
  for (const f of Object.keys(etc)) a.push('--ro-bind', path.join(HOME, 'etc', f), `/etc/${f}`);
  for (const f of ['ld.so.cache', 'services', 'ssl/openssl.cnf', 'ssl/certs']) a.push('--ro-bind-try', `/etc/${f}`, `/etc/${f}`);
  a.push('--ro-bind', exe, '/opt/node/bin/node', '--ro-bind', NODE, '/doctest/node', '--ro-bind', import.meta.filename, '/doctest/doctest.mjs', '--ro-bind', path.join(HOME, 'cert.pem'), '/doctest/cert.pem', '--ro-bind', path.join(HOME, 'key.pem'), '/doctest/key.pem');
  const env = { PATH: '/opt/node/bin:/usr/bin:/bin', HOME: '/home/test', USER: 'test', LANG: 'C.UTF-8', TZ: 'UTC', NO_COLOR: '1', SHELL: '/bin/sh', NODE_EXTRA_CA_CERTS: '/doctest/cert.pem' };
  if (exe !== NODE && process.env.BODE_DEV_LIB) { a.push('--ro-bind', process.env.BODE_DEV_LIB, '/lib-of-bode'); env.BODE_DEV_LIB = '/lib-of-bode'; }
  for (const [k, v] of Object.entries(env)) a.push('--setenv', k, v);
  a.push('--chdir', '/work', '--', '/doctest/node', '/doctest/doctest.mjs', '--inside');
  return a;
}
/** Runs an example: { code, out, err, files, asked, stopped }. */
function run(exe, { files, command, stdin }) {
  return new Promise((resolve) => {
    const child = spawn('bwrap', sandbox(exe), { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH } });
    let text = '', err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.stdout.setEncoding('utf8').on('data', (d) => { text += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.on('error', (e) => { console.error(`no bubblewrap: ${e.message}`); process.exit(2); });
    child.on('close', () => { clearTimeout(timer); try { resolve(JSON.parse(text)); } catch { resolve({ code: 'lost', out: text, err, files: {}, asked: [], stopped: false }); } });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ files, command, stdin }));
  });
}

/** In the sandbox: files, servers, the example, and what it did. */
async function inside() {
  let spec = '';
  for await (const d of process.stdin.setEncoding('utf8')) spec += d;
  const { files, command, stdin } = JSON.parse(spec), key = fs.readFileSync('/doctest/key.pem', 'utf8'), cert = fs.readFileSync('/doctest/cert.pem', 'utf8');
  const text = 'The first line.\nThe second line.\nhello world\n', given = { ...files };
  for (const f of ['input.txt', 'file.txt', 'source.txt', 'message.txt', 'hello.txt', 'sample.txt', 'temp.txt', 'unwanted.txt', 'my_file.txt', 'the.file.txt', 'thefile.txt', 'big-file.txt', 'oldFile.txt', 'member.txt', 'path/file.txt', 'data/file.txt', 'log.txt', 'test.txt', 'data.txt', 'a.txt',
    'example.txt', 'old.txt']) given[f] ??= text;
  for (const f of ['config.json', 'object.json', 'test.json', 'foo.json', 'data.json']) given[f] ??= '{ "name": "example", "list": [1, 2] }\n';
  for (const f of ['index.html', 'myfile.html', 'quux.html']) given[f] ??= '<!doctype html><title>Example</title>\n';
  for (const n of ['server-', 'client-', 'localhost-', 'default-', 'api-', 'www-', 'my-server-', '', 'agent2-', 'test_', 'example-']) { given[`${n}cert.pem`] ??= cert; given[`${n}key.pem`] ??= key; }
  for (const f of ['private-key.pem', 'localhost-privkey.pem', 'privkey.pem', 'private.pem']) given[f] ??= key;
  for (const f of ['certificate.pem', 'ca-cert.pem', 'ca.pem', 'cert.crt']) given[f] ??= cert;
  for (const [f, t] of Object.entries(given)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }
  const listing = () => { const out = {}; for (const e of fs.readdirSync('.', { recursive: true, withFileTypes: true })) { const f = path.join(e.parentPath, e.name); if (e.isFile()) { try { const t = fs.readFileSync(f); out[f] = t.length < 4000 && !t.includes(0) ? t.toString() : `${t.length < 4000 ? crypto.hash('sha1', t) : 'long'}`; } catch (err) { out[f] = err.code; } } else out[f] = e.isDirectory() ? 'folder' : e.isSymbolicLink() ? `-> ${fs.readlinkSync(f)}` : 'other'; } return out; };
  const before = listing();
  // the network of the examples
  const answer = (req, res) => { let n = 0; req.on('data', (d) => { n += d.length; }).on('end', () => { const body = `${req.method} ${req.url} at ${req.headers.host}, ${n} bytes\n`; res.writeHead(200, { 'content-type': 'text/plain', 'content-length': body.length, date: 'Thu, 01 Jan 2026 00:00:00 GMT' }); res.end(req.method === 'HEAD' ? undefined : body); }); };
  const own = [http.createServer(answer).listen(80), https.createServer({ key, cert }, answer).listen(443)], names = dgram.createSocket('udp4');
  names.on('message', (q, from) => { let at = 12; while (q[at]) at += q[at] + 1; const type = q.readUInt16BE(at + 1), end = at + 5, a = type === 1 && Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 127, 0, 0, 1]); const head = Buffer.from(q.subarray(0, end)); head[2] = 0x81; head[3] = 0x80; head.writeUInt16BE(a ? 1 : 0, 6); head.writeUInt32BE(0, 8); names.send(a ? Buffer.concat([head, a]) : head, from.port, from.address); });
  names.on('error', () => {});
  await Promise.all([...own.map((s) => new Promise((r) => { s.once('listening', r).once('error', r); })), new Promise((r) => { names.once('error', r); names.bind(53, '127.0.0.1', r); })]);
  /** The ports that others listen on. */
  const ports = () => {
    const found = new Map();
    for (const f of ['tcp', 'tcp6']) for (const l of fs.readFileSync(`/proc/net/${f}`, 'utf8').split('\n').slice(1)) { const [, local, , state] = l.trim().split(/\s+/); if (state === '0A') found.set(parseInt(local.split(':')[1], 16), f === 'tcp' ? '127.0.0.1' : '::1'); }
    for (const p of [80, 443]) found.delete(p);
    return [...found];
  };
  const [cmd, ...args] = command, child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  let out = '', err = '', ended = false, stopped = false;
  child.stdout.setEncoding('utf8').on('data', (d) => { if (out.length < 200_000) out += d; });
  child.stderr.setEncoding('utf8').on('data', (d) => { if (err.length < 200_000) err += d; });
  child.stdin.on('error', () => {});
  child.stdin.end(stdin ?? 'hello\nworld\n');
  const done = new Promise((resolve) => { child.on('exit', (code, signal) => { ended = true; resolve(signal ?? code); }); child.on('error', (e) => { ended = true; resolve(e.code); }); });
  const start = Date.now(), asked = [], seen = new Set();
  let quietSince = Date.now(), last = 0;
  while (!ended && Date.now() - start < 12_000) {
    await Promise.race([done, sleep(50)]);
    if (out.length + err.length !== last) { last = out.length + err.length; quietSince = Date.now(); }
    const fresh = ports().filter(([p]) => !seen.has(p));
    if (fresh.length > 0) { await sleep(150); for (const [p, host] of fresh) { seen.add(p); asked.push(await ask(p, host)); } quietSince = Date.now(); }
    // one that listens has nothing more to say then; others may wait for a timer
    if (Date.now() - quietSince > (asked.length > 0 ? 800 : 3500) && Date.now() - start > 1500) break;
  }
  if (!ended) {
    stopped = true;
    for (const s of ['SIGTERM', 'SIGKILL']) { try { process.kill(-child.pid, s); } catch {} await Promise.race([done, sleep(500)]); if (ended) break; }
  }
  const code = await Promise.race([done, sleep(1000, 'alive')]);
  await sleep(20);
  const after = listing(), changed = {};
  for (const f of new Set([...Object.keys(before), ...Object.keys(after)])) if (before[f] !== after[f]) changed[f] = after[f] ?? 'gone';
  fs.writeSync(1, JSON.stringify({ code, out, err, files: changed, asked, stopped }));
  process.exit(0);
}
/** Asks a server for something: whether it wants TLS and HTTP/2 is found out by trying. */
async function ask(port, host) {
  const clean = (t) => t.replace(/^date: .*\r?\n/gim, '').slice(0, 2000);
  const exchange = (socket, text) => new Promise((resolve) => {
    let got = Buffer.alloc(0);
    const finish = () => { clearTimeout(timer); socket.destroy(); resolve(got); }, timer = setTimeout(finish, 700);
    socket.on('data', (d) => { got = Buffer.concat([got, d]); }).on('error', finish).on('close', finish);
    socket.write(text);
  });
  const request = 'GET /path?a=1 HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n';
  const plain = await exchange(net.connect(port, host), request);
  // a frame of HTTP/2: SETTINGS or GOAWAY; an alert of TLS
  if (plain.length > 9 && plain[0] === 0 && (plain[3] === 4 || plain[3] === 7)) return `h2 ${await askHttp2(`http://${host.includes(':') ? `[${host}]` : host}:${port}`)}`;
  if (plain.length === 0 || plain[0] === 0x15) {
    const secure = await new Promise((resolve) => { const s = tls.connect({ port, host, rejectUnauthorized: false, ALPNProtocols: ['h2', 'http/1.1'], servername: 'localhost' }, () => resolve(s)); s.on('error', () => resolve(undefined)); s.setTimeout(700, () => { s.destroy(); resolve(undefined); }); });
    if (secure === undefined) return plain.length === 0 ? 'no answer' : 'an alert';
    if (secure.alpnProtocol === 'h2') { secure.destroy(); return `h2 with TLS ${await askHttp2(`https://localhost:${port}`)}`; }
    return `TLS ${clean((await exchange(secure, request)).toString('latin1'))}`;
  }
  return clean(plain.toString('latin1'));
}
function askHttp2(url) {
  return new Promise((resolve) => {
    let text = '';
    const session = http2.connect(url, { rejectUnauthorized: false }), finish = () => { clearTimeout(timer); session.destroy(); resolve(text); }, timer = setTimeout(finish, 700);
    session.on('error', (e) => { text += e.code; finish(); });
    session.on('stream', (s, h) => { text += `push ${h[':path']}\n`; s.on('error', () => {}); });
    session.request({ ':path': '/path?a=1' }).on('response', ({ date, ...h }) => { text += `${JSON.stringify(h)}\n`; }).on('data', (d) => { text += d; }).on('error', (e) => { text += e.code; }).on('close', finish).end();
  });
}

// ---- comparing

/** What the runs of Node and of bode have to have in common: neither places in the library, nor times, addresses and process ids. */
function normal(text) {
  return text.replace(/\r/g, '')
    // the place that comes before an uncaught error, if it is in the library, and its frames there
    .replace(/^node:[\w/]+(?::\d+)?\n.*\n *\^+\n(?:\n)?/gm, '').replace(/^ +at (?:.*\()?(?:node:[\w/:-]+|<anonymous>|native)\)?(?: \{)?\n/gm, (l) => (l.includes('{') ? '{\n' : ''))
    .replace(/^ +at .* \{$/gm, '{').replace(/^ +at .*\n/gm, '')
    .replace(/\(node:\d+\)/g, '(node:PID)').replace(/\b(pid:? |worker |process )\d+/gi, '$1N').replace(/^\d+ is alive/gm, 'N is alive')
    .replace(/(ws:\/\/[\w.:]+\/)[\da-f-]{36}/g, '$1UUID').replace(/^ +bode: '[\d.]+',\n/gm, '')
    // how long tests took, and how many frames there were
    .replace(/\([\d.]+ms\)/g, '(Nms)').replace(/\bduration_ms [\d.]+/g, 'duration_ms N').replace(/^ +\.\.\. \d+ lines matching .*\n/gm, '')
    // an error without any frame is printed in brackets
    .replace(/^( *)\[(\w*Error\b.*)\](?= \{$|$)/gm, '$1$2').replace(/ \{$/gm, '\n{').replace(/^ *\{$/gm, '{').replace(/[ \t]+$/gm, '');
}
/** Without the places shown before uncaught errors, of which one of the two may be in the library. */
const placeless = (text) => normal(text.replace(/\r/g, '').replace(/^(?:node:[\w/]+|file:\/\/\/\S+|\/\S+)(?::\d+)?\n(?:.*\n *\^*\n)?\n?/gm, '')).replace(/^\n+/gm, '');
const inLibrary = (text) => /^node:[\w/]+:\d+\r?\n/m.test(text);
const vague = (l) => l.replace(/0x[0-9a-f]+/gi, 'H').replace(/\b[0-9a-f]{12,}\b/gi, 'H').replace(/[A-Za-z0-9+/_-]{24,}={0,2}/g, 'B').replace(/\d+(?:\.\d+)?(?:e[+-]?\d+)?/g, 'N').replace(/\bN(?:ns|μs|ms|m?s)\b/g, 'NT');
/** Whether two texts are alike, where `again` is what Node printed the second time. With `cut`, both were stopped, and one may have come further. */
function alike(a, b, again, cut) {
  if (a === b) return true;
  const [x, y, z] = [a, b, again].map((t) => t.split('\n'));
  if (cut) { const n = Math.min(x.length, y.length); if (n < 2) return x.length === y.length; x.length = y.length = n - 1; }
  if (x.length !== y.length) return a !== again && x.length !== z.length ? undefined : false;
  let sure = true;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) { if (x[i] === z[i]) return false; if (vague(x[i]) !== vague(y[i])) sure = undefined; }
  return sure;
}
const parts = { code: (r) => `${r.code}`, out: (r) => normal(r.out), err: (r) => normal(r.err), files: (r) => Object.entries(r.files).map(([f, t]) => (/profile$|heapsnapshot$|\d\.log$/.test(f) ? f.replace(/\d+/g, 'N') : `${f}: ${t}`)).sort().join('\n'), asked: (r) => r.asked.join('\n').replace(/no answer|HTTP\/1\.0 400 Bad Request[^]*?WebSockets request was expected\s*/g, '').trim() }; // (a debugged program is there for a moment only)
/** The parts in which the results differ: [name, surely]. */
function compare(node, bode, again) {
  const out = [];
  for (const [name, of] of Object.entries(parts)) { const same = alike(of(node), of(bode), of(again), node.stopped && bode.stopped && name !== 'code'); if (same !== true && !(name === 'err' && (inLibrary(node.err) || inLibrary(bode.err)) && placeless(node.err) === placeless(bode.err))) out.push([name, same === false]); }
  return out;
}

// ---- pieces of programs

const requireHere = createRequire(import.meta.url), exportsOf = (page) => { const name = { test: 'node:test', sqlite: 'node:sqlite', stream_iter: 'node:stream/iter', webcrypto: 'node:crypto', perf_hooks: 'node:perf_hooks', async_context: 'node:async_hooks' }[page] ?? page; try { return [name, Object.keys(requireHere(name))]; } catch { return [name, []]; } };
/** Makes the variables that a piece lacks: modules by their names, and what the module of the page exports. */
const prelude = (page) => `const { builtinModules } = require('module');
const give = (name, get) => { if (!(name in globalThis)) Object.defineProperty(globalThis, name, { configurable: true, enumerable: false, get, set(value) { Object.defineProperty(globalThis, name, { value, writable: true, configurable: true }); } }); };
for (const name of builtinModules) if (/^[a-z]\\w*$/.test(name)) give(name, () => require(name));
give('fsPromises', () => require('fs/promises')); give('EventEmitter', () => require('events')); give('assert', () => require('assert'));
for (const name of ${JSON.stringify(exportsOf(page)[1])}) give(name, () => require(${JSON.stringify(exportsOf(page)[0])})[name]);
`;
const declares = (text, name) => new RegExp(`\\b(?:const|let|var|function\\*?|class)\\s+(?:${name}\\b|[{[][^}\\]]*\\b${name}\\b)|\\bimport\\b[^;]*\\b${name}\\b[^;]*\\bfrom\\b`).test(text);
const lacks = (r) => /^ReferenceError: (\w+) is not defined/m.exec(r.err)?.[1];
/** Runs an example with Node until it has what it needs. */
async function complete(e) {
  let node = await run(NODE, e), tried = 0;
  const used = new Set();
  while (e.main !== undefined && lacks(node) !== undefined && tried++ < 5) {
    const name = lacks(node), next = { ...e, files: { ...e.files } }, above = e.before.find((p) => !used.has(p) && declares(p.text, name));
    if (above !== undefined) { used.add(above); next.files[e.main] = `${above.text}\n${e.files[e.main]}`; } else if (!e.command.includes('./prelude.cjs')) { next.files['prelude.cjs'] = prelude(e.page); next.command = [e.command[0], '-r', './prelude.cjs', ...e.command.slice(1)]; } else break;
    const again = await run(NODE, next);
    // (two pieces that do not go together)
    if (/^SyntaxError/m.test(again.err)) { if (above !== undefined) continue; break; }
    e = next; node = again;
  }
  return { e, node };
}

// ---- all of it

const stays = new Map((fs.existsSync(STAYS) ? fs.readFileSync(STAYS, 'utf8') : '').split('\n').filter((l) => l !== '' && !l.startsWith('//')).map((l) => [l.split(' ')[0], l.slice(l.indexOf(' ') + 1)]));
const pages = fs.readdirSync(DOCS).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
let all = pages.flatMap(examplesOf).filter((e) => wanted.length === 0 || wanted.some((w) => (w.includes('#') ? w === e.id : w === e.page)));
if (o.shard) all = all.filter((_, i) => i % o.shard[1] === o.shard[0] - 1);
if (all.length === 0) { console.error('no such example'); process.exit(2); }
const results = [], queue = [...all.keys()];
const indent = (t) => t.split('\n').slice(0, 40).map((l) => `      ${l.slice(0, 300)}`).join('\n');
async function work() {
  for (let i; (i = queue.shift()) !== undefined;) {
    const { e, node } = await complete(all[i]);
    let bode = await run(o.bin, e), again = await run(NODE, e), differs = compare(node, bode, again);
    // on a busy machine something may come too late: only what differs twice counts
    if (differs.length > 0) { bode = await run(o.bin, e); differs = compare(again, bode, node); }
    results[i] = { id: e.id, line: e.line, section: e.section, command: e.command, text: e.files[e.main], ranWell: node.code === 0 || node.stopped, node, bode, again, differs };
  }
}
if (o.from) {
  const wants = (r) => wanted.length === 0 || wanted.some((w) => w === r.id || w === r.id.split('#')[0]);
  results.push(...o.from.flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).filter(wants).map((r) => ({ ...r, differs: compare(r.again, r.bode, r.node) })));
} else await Promise.all(Array.from({ length: o.jobs }, work));

let bad = 0, unsteady = 0, known = 0;
for (const r of results) {
  if (o.node) console.log(`${r.id} ${r.node.stopped ? 'stopped' : r.node.code} ${JSON.stringify(r.node.err.split('\n').find((l) => /Error/.test(l)) ?? '')}`);
  if (r.differs.length === 0) { if (o.show && stays.has(r.id)) console.log(`${r.id} is in stays.txt, but the same`); continue; }
  if (stays.has(r.id)) { known++; continue; }
  const sure = r.differs.some(([, s]) => s);
  if (sure) bad++; else unsteady++;
  console.log(`${sure ? 'DIFFERENT' : 'unsteady'} ${r.id} (${r.section.replace(/^#+ /, '')}): ${r.differs.map(([n]) => n).join(', ')}`);
  if (o.show) for (const [n] of r.differs) console.log(`    ${n} of Node:\n${indent(parts[n](r.node))}\n    ${n} of bode:\n${indent(parts[n](r.bode))}`);
}
if (o.out) fs.writeFileSync(o.out, JSON.stringify(results));
console.log(`${results.length} examples, ${results.filter((r) => r.ranWell).length} of them end well with Node; ${bad} different, ${unsteady} perhaps, ${known} known`);
process.exitCode = bad > 0 ? 1 : 0;
