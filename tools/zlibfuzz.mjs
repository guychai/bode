#!/usr/bin/env node
// What deflate, gzip and raw streams give, byte for byte: bode and Node compress many texts and numbers, with all settings, at once and in pieces,
// and take them apart again step by step. Also many calls one after the other, of sizes that go up and down.
//
//   node tools/zlibfuzz.mjs [--count N] [--seed N] [--size N] [--only N] [--bin PATH] [--node PATH] [--show N]
//
// --count  how many inputs (default 2000)
// --size   the largest one in bytes (default 300000); small sizes are as likely as large ones
// --only   one input alone, by its number
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2), option = (name, value) => { const i = args.indexOf(name); return i === -1 ? value : args[i + 1]; };
const count = Number(option('--count', 2000)), seed = Number(option('--seed', 1)), most = Number(option('--size', 300000)), show = Number(option('--show', 10)), only = Number(option('--only', -1));
// (what a process keeps from one call to the next no longer changes after some long inputs: so each has only a few)
const first = Number(option('--first', 0)), AT_ONCE = 50;

/** Random numbers of one input, whatever the inputs before it took. */
function dice(n) {
  let s = Math.imul(seed * 65599 + n, 0x9E3779B1) | 0;
  const bits = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  return { bits, below: (m) => bits() % m, pick: (list) => list[bits() % list.length] };
}

/** Bytes that are alike in one of many ways. */
function data({ bits, below, pick }, size) {
  const out = Buffer.alloc(size), kind = below(9);
  const words = Array.from({ length: 5 + below(300) }, () => Buffer.from(Array.from({ length: 1 + below(12) }, () => 97 + below(26))));
  let at = 0;
  const literal = (limit) => { out[at++] = below(limit); };
  while (at < size) {
    switch (kind === 8 ? below(8) : kind) {
      case 0: literal(256); break;
      case 1: literal(pick([2, 4, 20])); break;
      case 2: case 3: at += pick(words).copy(out, at); if (at < size) out[at++] = 32; break;
      case 4: { const n = 1 + below(700), c = below(256); out.fill(c, at, Math.min(size, at + n)); at += n; break; }
      // a piece of what is there already, from near or far, with a byte that differs now and then
      case 5: case 6: {
        if (at < 4 || below(3) === 0) { literal(256); break; }
        const from = at - 1 - below(below(2) ? Math.min(at, 300) : at), n = Math.min(size - at, 3 + below(pick([5, 40, 400])));
        for (let i = 0; i < n; i++) out[at++] = out[from + i];
        break;
      }
      case 7: out[at] = at % 7 === 0 ? bits() : at >> 9; at++; break;
    }
  }
  return out;
}

const short = (b) => (b.length < 24 ? b.toString('hex') : `${b.length}:${createHash('sha1').update(b).digest('hex')}`);
const attempt = (f) => { try { return short(f()); } catch (e) { return `${e.code} ${e.message}`; } };

/** What the handle of a decompressor gives for each piece, and what it leaves of the input and of the room: programs that work with it by themselves (pngjs) rely on that. */
function steps({ below, pick }, name, packed, dictionary) {
  if (name === 'gzip' && below(4) === 0) packed = Buffer.concat([packed, zlib.gzipSync(packed.subarray(0, below(30)))]);
  if (below(4) === 0) packed = Buffer.concat([packed, Buffer.from('and more')]);
  if (below(6) === 0) packed[below(packed.length)] ^= 1 << below(8);
  // (a header that tells of a smaller window than there was)
  if (name === 'deflate' && below(6) === 0) { packed[0] = below(7) << 4 | 8; packed[1] &= 32; packed[1] |= (31 - (packed[0] * 256 + packed[1]) % 31) % 31; }
  const kind = { deflate: 'Inflate', deflateRaw: 'InflateRaw', gzip: 'Gunzip' }[name], z = new zlib[name !== 'deflateRaw' && below(3) === 0 ? 'Unzip' : kind]({ dictionary });
  const told = [], state = z._writeState, most = pick([4, 80, 9000]), all = below(2) === 0;
  let at = 0, error;
  z.on('error', () => {});
  z._handle.onerror = (message, errno, code) => { error = `${code} ${errno} ${message}`; };
  while (told.length < 400) {
    const room = 1 + below(most), out = Buffer.alloc(room), give = all ? packed.length - at : Math.min(packed.length - at, below(200));
    z._handle.writeSync(0, packed, at, give, out, 0, room);
    if (error) break;
    at += give - state[1];
    told.push(`${give} ${room}: ${state[1]} ${state[0]} ${out.toString('latin1', 0, room - state[0])}`);
    if (state[0] === room && at === packed.length || state[0] > 0 && all) break;
  }
  return `${told.join('\n')} ${error}`;
}

async function* results() {
  const { Z_NO_FLUSH, Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_FINISH, Z_BLOCK } = zlib.constants;
  for (let i = first; i < Math.min(count, first + AT_ONCE); i++) {
    if (only >= 0 && i !== only) continue;
    const d = dice(i), { below, pick } = d, bytes = data(d, Math.floor((most + 1) ** (below(1001) / 1000)) - 1 + below(2));
    const options = () => {
      const o = {};
      if (below(3)) o.level = below(11) - 1;
      if (below(3) === 0) o.windowBits = 9 + below(7);
      if (below(3) === 0) o.memLevel = 1 + below(9);
      if (below(3) === 0) o.strategy = below(5);
      if (below(4) === 0) o.chunkSize = pick([64, 65, 100, 1000, 16384, 40000, 200000]);
      if (below(6) === 0) o.finishFlush = pick([Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_BLOCK]);
      if (below(5) === 0) o.dictionary = below(2) ? data(d, below(40000)) : bytes.subarray(below(bytes.length + 1));
      return o;
    };
    const tell = (o) => JSON.stringify(o, (k, v) => (k === 'dictionary' ? v.data?.length ?? v.length : v));
    for (const name of ['deflate', 'deflateRaw', 'gzip']) {
      const o = options();
      if (name === 'gzip') delete o.dictionary;
      yield `${i} ${name} of ${bytes.length} ${tell(o)}: ${attempt(() => zlib[`${name}Sync`](bytes, o))}`;
      yield `${i} back from ${name}, step by step: ${attempt(() => Buffer.from(steps(dice(1e6 + i), name, zlib[`${name}Sync`](bytes.subarray(0, 20000), o), o.dictionary)))}`;
    }
    // in pieces, with flushes and other settings between them
    const o = options(), type = pick(['Deflate', 'DeflateRaw', 'Gzip']), done = [];
    if (type === 'Gzip') delete o.dictionary;
    const z = new zlib[type](o), got = [];
    z.on('data', (b) => got.push(b));
    const failed = new Promise((resolve) => { z.on('error', (e) => resolve(`${e.code} ${e.message}`)); });
    const whole = (async () => {
      for (let at = 0; at < bytes.length;) {
        const n = Math.min(bytes.length - at, 1 + below(pick([10, 300, 40000, 100000])));
        done.push(n);
        await new Promise((resolve) => { z.write(bytes.subarray(at, at + n), resolve); });
        at += n;
        if (below(3) === 0) { const kind = pick([Z_NO_FLUSH, Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_BLOCK]); done.push(`f${kind}`); await new Promise((resolve) => { z.flush(kind, resolve); }); }
        if (below(4) === 0) { const to = [below(11) - 1, below(5)]; done.push(`p${to}`); await new Promise((resolve) => { z.params(...to, resolve); }); }
        if (done.length > 60) { done.push('…'); z.write(bytes.subarray(at)); break; }
      }
      const end = new Promise((resolve) => { z.on('end', resolve); });
      z.end();
      await end;
      return short(Buffer.concat(got));
    })();
    const end = await Promise.race([whole, failed]);
    yield `${i} ${type} of ${bytes.length} ${tell(o)} in pieces ${done.join(' ').slice(0, 200)}: ${end}`;
    // one call after the other with the same settings, longer and shorter ones, as the synchronous ones without any keep their tables from one to the next; a stream is open meanwhile
    const p = below(2) ? undefined : options(), turns = [], name = pick(['deflate', 'deflateRaw', 'gzip']);
    if (name === 'gzip') delete p?.dictionary;
    const store = data(d, 70000), open = zlib[`create${name[0].toUpperCase()}${name.slice(1)}`](p), parts = [];
    const over = new Promise((resolve) => { open.on('data', (b) => parts.push(b)).on('end', () => resolve(short(Buffer.concat(parts)))).on('error', (e) => resolve(`${e.code} ${e.message}`)); });
    for (let k = 3 + below(8); k > 0; k--) {
      const n = Math.min(store.length, pick([below(100), 900 + below(6000), 16370 + below(24), 16385 + below(16000), 32758 + below(20), 65526 + below(20), below(store.length)]));
      const from = below(store.length - n + 1), piece = store.subarray(from, from + n), how = below(6);
      if (how === 0) turns.push(`${n} by itself ${await new Promise((resolve) => { zlib[name](piece, p, (e, b) => resolve(e ? `${e.code} ${e.message}` : short(b))); })}`);
      else if (how === 1) { turns.push(`${n} to the stream`); await new Promise((resolve) => { open.write(piece, resolve); }); }
      else turns.push(`${n} ${attempt(() => zlib[`${name}Sync`](piece, p))}`);
    }
    open.end();
    yield `${i} ${name} ${p ? tell(p) : 'without settings'} in turn: ${turns.join(', ')}; the stream: ${await over}`;
  }
}

if (args.includes('--results')) {
  let out = '';
  for await (const line of results()) { out += `${line}\n`; if (out.length > 1e5) { process.stdout.write(out); out = ''; } }
  process.stdout.write(out);
} else {
  const own = fileURLToPath(import.meta.url), bode = path.resolve(option('--bin', './bode'));
  const [right, got] = [option('--node', process.execPath), bode].map((bin) => {
    const from = performance.now(), lines = [];
    let ended;
    for (let at = only >= 0 ? only - only % AT_ONCE : 0; at < (only >= 0 ? only + 1 : count); at += AT_ONCE) {
      const r = spawnSync(bin, [own, ...args, '--results', '--first', `${at}`], { encoding: 'utf8', maxBuffer: 2 ** 30, stdio: ['ignore', 'pipe', 'inherit'] });
      // (a process that ends early says less: what is missing then must not move the others)
      const said = r.stdout.split('\n').slice(0, -1), due = only >= 0 ? 8 : 8 * Math.min(AT_ONCE, count - at);
      if (r.status !== 0) ended ??= `, ended with ${r.signal ?? r.status} in the inputs from ${at} on`;
      for (let k = 0; k < due; k++) lines.push(said[k]);
    }
    console.log(`${path.basename(bin)}: ${((performance.now() - from) / 1000).toFixed(1)} s${ended ?? ''}`);
    return { ended, lines };
  });
  const bad = right.lines.flatMap((line, i) => (line === got.lines[i] ? [] : [`${line}\n  bode: ${got.lines[i]}`]));
  for (const line of bad.slice(0, show)) console.log(line);
  console.log(`${right.lines.length} results, ${bad.length} differ (--seed ${seed})`);
  process.exitCode = bad.length > 0 || right.ended || got.ended ? 1 : 0;
}
