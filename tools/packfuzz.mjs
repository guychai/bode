#!/usr/bin/env node
// Does what bode packs come out again as it went in? Brotli, Zstandard, gzip and raw deflate with small windows, at once and in pieces; Node unpacks it, and bode what Node packs.
// Brotli and Zstandard may pack in another way than Node, so tools/zlibfuzz.mjs cannot compare them. The data has copies from right at the ends of the window, and at the places
// where windows move on, near the end of what is given: that is where a wrong distance hides.
//
//   node tools/packfuzz.mjs [--seconds N] [--seed N] [--jobs N] [--bin PATH] [--only br|zstd|gzip|raw]
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2), option = (name, value) => { const i = args.indexOf(name); return i === -1 ? value : args[i + 1]; };
const seconds = Number(option('--seconds', 60)), first = Number(option('--seed', 1)), jobs = Number(option('--jobs', 2)), only = option('--only', '');
const KINDS = {
  br: ['brotliCompressSync', 'createBrotliCompress', 'brotliDecompressSync'], zstd: ['zstdCompressSync', 'createZstdCompress', 'zstdDecompressSync'],
  gzip: ['gzipSync', 'createGzip', 'gunzipSync'], raw: ['deflateRawSync', 'createDeflateRaw', 'inflateRawSync'],
}, NAMES = Object.keys(KINDS), C = zlib.constants;

/** Packs until time is up; each result goes to the output: its kind, number and length, the sum of the input, and itself. */
async function pack(seed) {
  let s = Math.imul(seed, 0x9E3779B1) | 0;
  const bits = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  const below = (n) => bits() % n, pick = (list) => list[below(list.length)], end = Date.now() + seconds * 1000;
  for (let n = 0; Date.now() < end; n++) {
    const kind = only || pick(NAMES), log = kind === 'br' || kind === 'zstd' ? 10 + below(7) : 9 + below(5), w = 1 << log;
    // (deflate's window moves on 262 before its end)
    const margin = pick([0, 16, 262]), near = () => (1 + below(6)) * w - margin, size = Math.max(1, below(3) ? near() + below(300) : below(4 * w)), bytes = Buffer.alloc(size), style = below(3);
    const copy = (at, back, most) => { const from = Math.min(at, Math.max(1, back)), len = Math.min(size - at, most); for (let i = 0; i < len; i++) bytes[at + i] = bytes[at + i - from]; return len; };
    for (let at = 0; at < size;) {
      if (at > 20 && below(style === 0 ? 3 : 12) === 0) at += copy(at, pick([w - margin, 1 + below(w), 1 + below(40)]) + below(3) - 1, 3 + below(pick([4, 20, 300, 3000])));
      else for (let i = 1 + below(style === 2 ? 400 : 30); i > 0 && at < size; i--) bytes[at++] = style === 1 ? 97 + below(4) : below(256);
    }
    for (let i = below(4); i > 0; i--) { const at = near() + below(5) - 3; if (at > 0 && at < size) copy(at, w - margin + pick([0, 0, 1, -1]), 4 + below(20)); }
    const params = kind === 'br' ? { [C.BROTLI_PARAM_LGWIN]: log, [C.BROTLI_PARAM_QUALITY]: below(12), [C.BROTLI_PARAM_MODE]: below(3), [C.BROTLI_PARAM_LGBLOCK]: pick([0, 16, 18]) }
      : { [C.ZSTD_c_windowLog]: log, [C.ZSTD_c_compressionLevel]: pick([-5, 1, 2, 3, 4, 5, 6, 8, 10, 13, 16, 19]), [C.ZSTD_c_checksumFlag]: below(2) };
    const o = kind === 'br' || kind === 'zstd' ? { params } : { windowBits: log, level: 1 + below(9), memLevel: 1 + below(9) };
    let out;
    if (below(2)) out = zlib[KINDS[kind][0]](bytes, o);
    else {
      const z = zlib[KINDS[kind][1]](o), got = [];
      const done = new Promise((resolve, reject) => { z.on('data', (b) => got.push(b)).on('end', resolve).on('error', reject); });
      for (let at = 0; at < size;) {
        const k = below(3) ? 1 + below(pick([50, w, 2 * w])) : Math.max(1, near() + below(200) - at);
        z.write(bytes.subarray(at, at + k));
        at += k;
        if (below(2)) await new Promise((resolve) => { z.flush(resolve); });
      }
      z.end();
      await done;
      out = Buffer.concat(got);
    }
    const head = Buffer.alloc(9);
    head[0] = NAMES.indexOf(kind);
    head.writeUInt32LE(n, 1);
    head.writeUInt32LE(out.length, 5);
    if (!process.stdout.write(Buffer.concat([head, createHash('sha1').update(bytes).digest(), out]))) await new Promise((resolve) => { process.stdout.once('drain', resolve); });
  }
}

/** Unpacks what comes, and tells which were not what went in. */
async function unpack() {
  let rest = Buffer.alloc(0);
  const all = NAMES.map(() => 0), wrong = [];
  for await (const more of process.stdin) {
    rest = Buffer.concat([rest, more]);
    let at = 0;
    while (rest.length >= at + 29) {
      const kind = rest[at], n = rest.readUInt32LE(at + 1), to = at + 29 + rest.readUInt32LE(at + 5);
      if (rest.length < to) break;
      all[kind]++;
      let fault = 'other data';
      try { if (createHash('sha1').update(zlib[KINDS[NAMES[kind]][2]](rest.subarray(at + 29, to))).digest().equals(rest.subarray(at + 9, at + 29))) fault = ''; } catch (e) { fault = e.code ?? e.message; }
      if (fault) wrong.push(`${NAMES[kind]} ${n}: ${fault}`);
      at = to;
    }
    rest = rest.subarray(at);
  }
  if (rest.length) wrong.push('the end is missing');
  console.log(JSON.stringify({ all, wrong }));
}

if (args.includes('--pack')) await pack(first);
else if (args.includes('--unpack')) await unpack();
else {
  const self = fileURLToPath(import.meta.url), bin = path.resolve(option('--bin', path.join(path.dirname(self), '..', 'bode')));
  const turn = (packer, unpacker, seed) => new Promise((resolve) => {
    const from = spawn(packer, [self, '--pack', '--seed', String(seed), '--seconds', String(packer === bin ? seconds : seconds / 4), '--only', only], { stdio: ['ignore', 'pipe', 'inherit'] });
    const to = spawn(unpacker, [self, '--unpack'], { stdio: [from.stdout, 'pipe', 'inherit'] });
    let text = '', code;
    from.on('exit', (c, signal) => { code = c ?? signal; });
    to.stdout.on('data', (b) => { text += b; }).on('end', () => setImmediate(() => {
      let r;
      try { r = JSON.parse(text); } catch { r = { all: [], wrong: ['nothing came from what unpacks'] }; }
      if (code) r.wrong.push(`what packs ended with ${code}`);
      console.log(`${packer === bin ? 'bode packs, Node unpacks' : 'Node packs, bode unpacks'}, --seed ${seed}: ${NAMES.map((n, i) => `${n} ${r.all[i]}`).join(', ')}; ${r.wrong.length} wrong`);
      for (const w of r.wrong.slice(0, 10)) console.log(`  ${w}`);
      resolve(r.wrong.length === 0 && r.all.some((n) => n > 0));
    }));
  });
  const turns = [];
  for (let i = 0; i < jobs; i++) turns.push(turn(bin, process.execPath, first + i));
  let good = (await Promise.all(turns)).every(Boolean);
  good = await turn(process.execPath, bin, first) && good;
  process.exit(good ? 0 : 1);
}
