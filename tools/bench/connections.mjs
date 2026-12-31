#!/usr/bin/env node
// Compares what connections cost: CPU time in microseconds for each handshake of TLS, answer over https and HTTP/2, and message of a WebSocket, at both ends.
//
//   node tools/bench/connections.mjs [KIND...] [--bin PATH[,VARIABLE=VALUE...]]... [--rounds N] [--part N] [--end server|client] [--json]
//
// KIND   the beginning of names, as `handshake` or `h2`. WebSockets take part where the package `ws` lies in PACKAGES (third_party/packages)
// --bin  a binary to measure; the last is what the others are compared with, and the other end of all connections, so that is `node`
// --part a multiple of the usual numbers of connections, answers and messages
// Shown is the least of all rounds, which the binaries take in turns, and in parentheses what of that was outside the kernel.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..'), PACKAGES = process.env.PACKAGES ?? path.join(ROOT, 'third_party/packages');
const names = [], bins = [];
let rounds = 5, part = 1, ends = ['server', 'client'], json = false;
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') bins.push(a[++i]); else if (a[i] === '--rounds') rounds = Number(a[++i]); else if (a[i] === '--part') part = Number(a[++i]); else if (a[i] === '--end') ends = [a[++i]]; else if (a[i] === '--json') json = true; else names.push(a[i]);
}
if (bins.length === 0) bins.push(path.join(ROOT, 'bode'), 'node');

const KINDS = {};
for (const [cert, of] of [['ec', 'ECDSA P-256'], ['rsa', 'RSA-2048']]) for (const [group, name] of [['X25519', 'X25519'], ['X25519MLKEM768', 'with ML-KEM']]) KINDS[`handshake ${of}, ${name}`] = { does: 'handshake', to: `tls-${cert}`, cert, group, n: 200 };
KINDS['handshake resumed'] = { does: 'resume', to: 'tls-ec', cert: 'ec', group: 'X25519', n: 300 };
for (const body of ['1k', '100k']) KINDS[`https ${body}`] = { does: 'https', to: 'https', body, n: body === '1k' ? 4000 : 600 };
for (const secure of [false, true]) for (const body of ['100', '100k']) for (const streams of [1, 10, 100]) KINDS[`h2${secure ? '' : 'c'} ${body}, ${streams} stream${streams > 1 ? 's' : ''}`] = { does: 'h2', to: secure ? 'h2' : 'h2c', secure, body, streams, n: body === '100' ? 4000 : 500 };
for (const zip of [false, true]) for (const rows of [1, 40]) KINDS[`ws ${rows === 1 ? 'small' : '1k'}${zip ? ', deflate' : ''}`] = { does: 'ws', to: zip ? 'wsz' : 'ws', zip, rows, n: zip ? 3000 : 8000 };

// ---- certificates: a root, one between, and a leaf for localhost
const der = (tag, ...parts) => { const b = Buffer.concat(parts), n = b.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), b]); };
const oid = (hex) => der(6, Buffer.from(hex, 'hex')), seq = (...parts) => der(0x30, ...parts), TRUE = Buffer.from([1, 1, 255]);
function chain(type, options, algorithm) {
  const make = () => crypto.generateKeyPairSync(type, options), called = (text) => seq(der(0x31, seq(oid('550403'), der(12, Buffer.from(text)))));
  const one = (subject, keys, issuer, by, ca) => {
    const extensions = der(0xa3, seq(seq(oid('551d13'), TRUE, der(4, ca ? seq(TRUE) : seq())), seq(oid('551d11'), der(4, seq(der(0x82, Buffer.from('localhost')))))));
    const body = seq(der(0xa0, der(2, Buffer.from([2]))), der(2, crypto.randomBytes(8).fill(1, 0, 1)), algorithm, called(issuer), seq(der(23, Buffer.from('250101000000Z')), der(23, Buffer.from('491231235959Z'))), called(subject), keys.publicKey.export({ type: 'spki', format: 'der' }), extensions);
    return `-----BEGIN CERTIFICATE-----\n${seq(body, algorithm, der(3, Buffer.from([0]), crypto.sign('sha256', body, by.privateKey))).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  };
  const root = make(), between = make(), leaf = make();
  return { ca: one('Root', root, 'Root', root, true), cert: one('localhost', leaf, 'Between', between, false) + one('Between', between, 'Root', root, true), key: leaf.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'connections-')), file = path.join(temp, 'pki.json');
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));
fs.writeFileSync(file, JSON.stringify({ ec: chain('ec', { namedCurve: 'P-256' }, seq(oid('2a8648ce3d040302'))), rsa: chain('rsa', { modulusLength: 2048 }, seq(oid('2a864886f70d01010b'), Buffer.from([5, 0]))) }));
async function start(bin, role) {
  const [exe, ...vars] = bin.split(','), env = { ...process.env };
  for (const v of vars) { const at = v.indexOf('='); env[v.slice(0, at)] = v.slice(at + 1); }
  const child = spawn(exe.includes('/') ? path.resolve(exe) : exe, [path.join(ROOT, 'tools/bench/connections_app.js'), role, file, PACKAGES], { env, stdio: ['pipe', 'pipe', 'inherit'] }), lines = [];
  let rest = '', wake;
  child.stdout.setEncoding('utf8').on('data', (t) => { const l = (rest + t).split('\n'); rest = l.pop(); lines.push(...l); wake?.(); }).on('end', () => { lines.push(`{"error":"${bin} ended"}`); wake?.(); });
  const next = async () => { while (lines.length === 0) await new Promise((done) => { wake = done; }); const o = JSON.parse(lines.shift()); if (o.error) throw new Error(`${bin}, ${role}: ${o.error}`); return o; };
  return { child, first: await next(), ask: (o) => { child.stdin.write(`${JSON.stringify(o)}\n`); return next(); } };
}
const last = bins.at(-1), pairs = [];
for (const [i, bin] of bins.entries()) for (const end of ends) pairs.push({ i, end, server: await start(end === 'server' ? bin : last, 'server'), client: await start(end === 'client' ? bin : last, 'client') });
async function run({ end, server, client }, { to, ...o }, n) {
  const before = await server.ask({}), { took } = await client.ask({ ...o, n, port: server.first.ports[to] }), after = await server.ask({});
  return end === 'client' ? [took.all / n, took.user / n] : [(after.all - before.all) / n, (after.user - before.user) / n];
}
const text = ([all, user]) => `${all.toFixed(1)} (${user.toFixed(1)})`.padStart(16), found = {};
if (!json) for (const end of ends) console.log(`${`us of CPU, ${end}`.padEnd(38)}${bins.map((b) => path.basename(path.dirname(path.resolve(b))).slice(-8).concat('/', path.basename(b)).slice(-14).padStart(16)).join('')}   against the last`);
for (const [kind, o] of Object.entries(KINDS)) {
  if ((names.length > 0 && !names.some((x) => kind.startsWith(x))) || pairs[0].server.first.ports[o.to] === undefined) continue;
  const n = Math.max(4, Math.ceil(o.n * part)), least = pairs.map(() => [Infinity, 0]);
  for (const p of pairs) await run(p, o, n * 2);
  for (let r = 0; r < rounds; r++) for (const [i, p] of pairs.entries()) { const took = await run(p, o, n); if (took[0] < least[i][0]) least[i] = took; }
  for (const end of ends) {
    const row = least.filter((_, i) => pairs[i].end === end);
    (found[kind] ??= {})[end] = row;
    if (!json) console.log(`${`${kind}, ${end}`.padEnd(38)}${row.map(text).join('')}   ${row.slice(0, -1).map((x) => (x[0] / row.at(-1)[0]).toFixed(2)).join(' ')}`);
  }
}
if (json) console.log(JSON.stringify(found));
// (they end by themselves, so that a profile of theirs is written)
await Promise.all(pairs.flatMap((p) => [p.client.child, p.server.child]).map((child) => new Promise((done) => { child.on('exit', done).stdin.end(); setTimeout(() => child.kill('SIGKILL'), 5000).unref(); })));
process.exit();
