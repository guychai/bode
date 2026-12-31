// What the library's image has loaded is not to be seen: `process.moduleLoadList` is that of a start without the image, and what a program changed before it asks for a module is what that finds.
'use strict';
const { spawnSync } = require('child_process');
const has = (name) => `process.moduleLoadList.includes('NativeModule ${name}')`;
const programs = {
  nothing: '',
  http: "require('http')",
  zlib: "require('zlib')",
  tls: "require('tls')",
  fetch: "fetch; new Headers(); new Request('http://a/')",
  forms: "new FormData(); new Response('a'); WebSocket; MessageChannel; TextDecoder; performance.now()",
  crypto: "require('crypto')",
  subtle: "crypto.subtle.digest('SHA-256', new Uint8Array(1)); crypto.randomUUID(); CryptoKey",
  random: "crypto.getRandomValues(new Uint8Array(4)); require('crypto').randomBytes(4)",
  small: "require('os'); require('assert'); require('string_decoder'); require('fs/promises')",
  one_after_the_other: "require('vm'); require('https'); require('child_process'); require('dns').promises; require('readline')",
  worker_threads: "require('worker_threads')",
  module: "require('module').registerHooks({}); require('perf_hooks').performance.now()",
  streams: "new ReadableStream(); structuredClone({}); new AbortController(); new Blob([])",
  output: "process.stdout.write(''); console.error; setTimeout(() => {}, 1)",
};
const run = (args, image) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, BODE_IMAGE: image } });
for (const [name, text] of Object.entries(programs)) {
  const list = `${text};\nconsole.log(process.moduleLoadList.join('\\n'))`;
  for (const [how, args] of [['', ['-e', list]], [' as a module', ['--input-type=module', '-e', `import { createRequire } from 'module'; const require = createRequire('/a'); ${list}`]],
    [' in a thread', ['-e', `new (require('worker_threads').Worker)(${JSON.stringify(list)}, { eval: true })`]]]) {
    const [there, off] = ['', 'off'].map((image) => run(args, image)), of = (r) => r.stdout.trim().split('\n');
    const same = there.stdout === off.stdout && there.status === 0 && of(off).length > 10;
    const [a, b] = [of(there), of(off)], at = a.findIndex((line, i) => line !== b[i]);
    console.log(`${name}${how}: ${same ? 'the same' : `${a.length} and ${b.length}, at ${at} ${a[at]} and ${b[at]}; more ${a.filter((x) => !b.includes(x))}; less ${b.filter((x) => !a.includes(x))} ${there.stderr}`}`);
  }
}
const early = (text) => { const r = run(['-e', text], ''); console.log(r.stdout.trim() + r.stderr); };
// (a name alone asks for nothing)
early(`const before = ${has('zlib')}, zlib = 1; console.log(before)`);
early(`const before = ${has('zlib')}; require('zlib'); console.log(before, ${has('zlib')})`);
early(`const before = ${has('zlib')}; require('_http_common'); require('net'); console.log(before, ${has('zlib')}, ${has('net')})`);
early(`const buffer = require('buffer'), was = buffer.kMaxLength; buffer.kMaxLength = 64;
const zlib = require('zlib'), { pbkdf2Sync } = require('crypto'); buffer.kMaxLength = was;
for (const f of [() => zlib.inflateSync(zlib.deflateSync(Buffer.alloc(128))), () => zlib.brotliDecompressSync(Buffer.from('G38A+CXCIrFAIAM=', 'base64'))]) try { console.log(f().length); } catch (err) { console.log(err.code); }`);
