// Workers that are stopped at any moment, within all kinds of long work, and what goes on between threads while one of them changes things or dies.
//
//   node tools/threaddeath.mjs [--bin PATH] [--seconds N] [--jobs N] [--seed N] [KIND...]
//
// First it starts workers that sort, compile, collect, compute keys, ask databases and so on without end, and stops each after a random time: it has to end
// soon, without an error. Then, one after the other: clones of shared memory that others write to, ports that travel between workers, broadcasts, locks,
// Atomics.wait and waitAsync, large messages, workers in workers, memories that grow under all of them, and what lies in messages when their receiver is gone. KIND names some of these or of that work.
// It fails when a result is wrong, a worker does not end, or threads or descriptors are left. Node passes too: `--bin node`.
import { Worker, isMainThread, workerData, parentPort, MessageChannel, BroadcastChannel, receiveMessageOnPort, locks, SHARE_ENV } from 'node:worker_threads';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const url = new URL(import.meta.url);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Says what is wrong at once and whole: what comes later may be cut off, or never come. */
const wrong = (bad, text) => { bad.push(text); fs.writeSync(1, `  WRONG ${text}\n`); };

/** What `promise` gives, or fails after `ms` of this machine's time: where more threads want to run than there are processors, that takes longer by as much. */
async function inTime(promise, ms, what) {
  const from = performance.now(), over = Symbol('over');
  let share = 0, last = from;
  for (;;) {
    let timer;
    const r = await Promise.race([promise, new Promise((done) => { timer = setTimeout(done, 250, over); })]);
    clearTimeout(timer);
    if (r !== over) return r;
    const now = performance.now(), load = os.loadavg()[0] / os.availableParallelism();
    // (a turn that itself came late says more than the load of the last minute; nothing counts for more than it should have lasted)
    share += Math.min(now - last, 250) / Math.max(1, load);
    last = now;
    if (share > ms) throw new Error(`${what} within ${Math.round(now - from)} ms, at a load of ${load.toFixed(1)} for each processor`);
  }
}

let state = 1;
const chance = () => { state = Math.imul(state, 1103515245) + 12345 & 0x7fffffff; return state / 0x7fffffff; };
const rnd = (n) => Math.floor(chance() * n);

// ---- work without end

const WORK = {
  sort: 'const a = Array.from({ length: 2e5 }, (_, i) => (i * 7919) % 1e5); for (;;) a.slice().sort((x, y) => x - y)',
  sortTexts: 'const a = Array.from({ length: 1e5 }, (_, i) => "k" + (i * 7919) % 1e5); for (;;) a.slice().sort()',
  parse: 'const t = JSON.stringify(Array.from({ length: 1e5 }, (_, i) => ({ i, s: "x" + i, n: null }))); for (;;) JSON.parse(t)',
  stringify: 'const o = Array.from({ length: 1e5 }, (_, i) => ({ i, s: "x" + i })); for (;;) JSON.stringify(o)',
  regexp: 'for (;;) /^(a+)+$/.test("a".repeat(30) + "b")',
  replace: 'const s = "ab".repeat(1e6); for (;;) s.replace(/a/g, (x) => x + x)',
  gzip: 'const z = require("zlib"), b = Buffer.alloc(3e6, "abcdefgh"); for (;;) z.gunzipSync(z.gzipSync(b))',
  gzipLater: 'const z = require("zlib"), b = Buffer.alloc(3e6, "xyz"); const f = () => z.gzip(b, () => z.brotliCompress(b.subarray(0, 1e5), f)); f(); f()',
  pbkdf2: 'const c = require("crypto"); for (;;) c.pbkdf2Sync("a", "b", 3e4, 64, "sha512")',
  scrypt: 'const c = require("crypto"); const f = () => c.scrypt("a", "b", 64, f); for (let i = 0; i < 5; i++) f()',
  rsa: 'const c = require("crypto"); for (;;) c.generateKeyPairSync("rsa", { modulusLength: 1024 })',
  hash: 'const c = require("crypto"), b = Buffer.alloc(1e7); for (;;) c.createHash("sha256").update(b).digest()',
  subtle: 'const s = crypto.subtle; (async () => { for (;;) { const k = await s.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]); await s.encrypt({ name: "AES-GCM", iv: new Uint8Array(12) }, k, new Uint8Array(1e6)); } })()',
  sqlite: 'const { DatabaseSync } = require("node:sqlite"); const d = new DatabaseSync(":memory:"); d.exec("create table t(a)"); for (;;) d.exec("with recursive c(x) as (select 1 union all select x + 1 from c where x < 50000) insert into t select x from c; delete from t")',
  sqliteFile: 'const { DatabaseSync } = require("node:sqlite"); const d = new DatabaseSync(process.env.FOLDER + "/" + require("worker_threads").threadId + ".db"); d.exec("create table if not exists t(a)"); d.function("f", (x) => x + 1); for (let i = 0; ; i++) d.prepare("insert into t values (f(?))").run(i)',
  wasm: 'const b = Buffer.from("0061736d01000000010401600000030201000707010372756e00000a0901070003400c000b0b", "hex"); new WebAssembly.Instance(new WebAssembly.Module(b)).exports.run()',
  suspends: 'const { inner } = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from("AGFzbQEAAAABBgFgAX8BfwIWAgFtBHdhaXQAAAFtB2JldHdlZW4AAAMDAgAABxECBWlubmVyAAIFb3V0ZXIAAwoPAgYAIAAQAAsGACAAEAEL", "base64")), { m: { wait: new WebAssembly.Suspending(async (n) => n), between: () => 0 } }).exports; const p = WebAssembly.promising(inner), f = () => p(1).then(f); for (let i = 0; i < 50; i++) f()',
  wasmCompiles: 'const b = Buffer.from("AGFzbQEAAAABBgFgAX8BfwIWAgFtBHdhaXQAAAFtB2JldHdlZW4AAAMDAgAABxECBWlubmVyAAIFb3V0ZXIAAwoPAgYAIAAQAAsGACAAEAEL", "base64"); const f = () => WebAssembly.compile(b).then(f); for (let i = 0; i < 9; i++) f()',
  imports: '(async () => { for (let i = 0; ; i++) await import("data:text/javascript,export default " + i); })()',
  finalizers: 'const r = new FinalizationRegistry((v) => r.register({}, v + 1)); setInterval(() => { for (let i = 0; i < 2e4; i++) r.register({}, i); }, 1)',
  garbage: 'const k = []; for (let i = 0; ; i++) k[i % 1e5] = { i, a: [i, {}] }',
  maps: 'for (;;) { const m = new Map(); for (let i = 0; i < 1e5; i++) m.set("k" + i, {}); }',
  copies: 'const o = { a: Array.from({ length: 1e5 }, (_, i) => ({ i })), b: new ArrayBuffer(1e6) }; for (;;) structuredClone(o)',
  serialize: 'const v = require("v8"); const o = Array.from({ length: 1e4 }, (_, i) => ({ i })); for (;;) v.deserialize(v.serialize(o))',
  // (with pauses, as a reader that is slower than the writer never comes to an end with what has gathered: in Node too)
  posts: 'const p = require("worker_threads").parentPort, w = new Int32Array(new SharedArrayBuffer(4)); for (;;) { for (let i = 0; i < 20; i++) p.postMessage(new ArrayBuffer(1e5)); Atomics.wait(w, 0, 0, 10); }',
  sleeps: 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)',
  bigint: 'let x = 3n; for (;;) x = (x ** 7n) % (2n ** 20000n)',
  dates: 'for (let i = 0; ; i++) new Intl.DateTimeFormat("de", { dateStyle: "full" }).format(i * 1e9)',
  compile: 'for (let i = 0; ; i++) new Function("a", "return a + " + i + ";" + "a + 1;".repeat(300))(1)',
  concat: 'for (;;) { let s = ""; for (let i = 0; i < 1e6; i++) s += i; s.charCodeAt(5); }',
  read: 'const fs = require("fs"); for (;;) fs.readFileSync(process.env.FOLDER + "/large").length',
  readLater: 'const fs = require("fs"); const f = () => fs.readFile(process.env.FOLDER + "/large", f); f(); f()',
  child: 'require("child_process").execSync("sleep 0.05")',
  childLater: 'const c = require("child_process"); const f = () => c.exec("echo 1", f); f()',
  connect: 'const n = require("net"); const s = n.createServer((c) => c.on("error", () => {}).pipe(c)).listen(0, "127.0.0.1", () => { const f = () => { const c = n.connect(s.address().port, "127.0.0.1"); c.write("x".repeat(1e4)); c.on("data", () => c.destroy()); c.on("close", f); c.on("error", () => {}); }; f(); })',
  generator: 'function* g() { for (;;) yield 1; } for (const x of g());',
  jobs: 'const f = async () => { for (;;) await null; }; f()',
  finally: 'const f = () => { try { for (;;); } finally { f(); } }; f()',
  proxy: 'const p = new Proxy({}, { get(t, k, r) { return r[k + "x"]; } }); for (;;) try { p.a; } catch {}',
  throws: 'process.on("uncaughtException", () => {}); setInterval(() => { throw 1; }, 1)',
  output: 'for (;;) process.stdout.write("")',
};

async function endWork(names, o, folder) {
  const until = Date.now() + o.seconds * 1000, bad = [];
  let count = 0;
  await Promise.all(Array.from({ length: o.jobs }, async () => {
    while (Date.now() < until) {
      const kind = names[rnd(names.length)];
      const worker = new Worker(WORK[kind], { eval: true, stdout: true, env: { ...process.env, FOLDER: folder } });
      worker.on('message', () => {});
      worker.on('error', (e) => wrong(bad, `${kind}: ${String(e?.stack ?? e)}`));
      const gone = new Promise((done) => worker.on('exit', done));
      if (rnd(5)) await new Promise((done) => { worker.once('online', done); gone.then(done); });
      await sleep(rnd(3) ? rnd(60) : 0);
      try { await inTime(worker.terminate(), o.patience, `${kind}: did not end`); } catch (e) { wrong(bad, e.message); return; }
      count++;
    }
  }));
  return [`${count} workers stopped`, bad];
}

// ---- between threads

// A module with shared memory `m.m` of 1 to 300 pages: `sum(from, to)` adds up words, `last()` writes 77 to the last word there is and reads it, and
// `inc(at, n)` adds 1 to a word n times.
const MEMORY = Buffer.from('AGFzbQEAAAABCwJgAn9/AX9gAAF/AgoBAW0BbQIDAawCAwQDAAEABxQDA3N1bQAABGxhc3QAAQNpbmMAAgpYAx8BAX8DQCACIAAoAgBqIQIgAEEEaiIAIAFJDQALIAILGQEBfz8AQRB0QQRrIgBBzQA2AgAgACgCAAscAANAIABBAf4eAgAaIAFBAWsiAQ0ACyAAKAIACw==', 'base64');

const BETWEEN = {
  clones: {
    async main(until, start) {
      const shared = new SharedArrayBuffer(4096, { maxByteLength: 1 << 20 });
      start({ shared });
      let n = 0;
      while (Date.now() < until) {
        const v = structuredClone({ all: new Uint8Array(shared), from8: new Uint8Array(shared, 8), view: new DataView(shared, 16, 64) });
        assert.ok(v.all.buffer instanceof SharedArrayBuffer && v.all.length >= 4096 && v.from8.byteOffset === 8 && v.view.byteLength === 64);
        assert.ok(structuredClone(new Uint8Array(shared).slice()).length >= 4096);
        const numbers = Array.from(new Float64Array(shared, 0, 64));
        for (const x of numbers) assert.strictEqual(typeof x, 'number');
        JSON.stringify(numbers);
        new Uint8Array(shared).toSorted();
        new Uint8Array(shared).sort();
        Buffer.from(shared).toString('utf8', 0, 300);
        Buffer.from(shared).toString('base64', 0, 300);
        if (++n % 20 === 0) await sleep(0);
      }
      return n;
    },
    worker({ shared }) {
      const words = new Uint32Array(shared);
      for (let i = 0; ; i++) {
        words[i % words.length] = Math.random() * 4294967296;
        if (i % 100000 === 0 && shared.byteLength < shared.maxByteLength) shared.grow(shared.byteLength + 8);
      }
    },
  },
  ports: {
    async main(until, start) {
      let n = 0;
      while (Date.now() < until) {
        const workers = [0, 1, 2].map(() => start({}));
        const channels = Array.from({ length: 8 }, () => new MessageChannel());
        for (const { port1, port2 } of channels) {
          port1.on('message', () => n++);
          workers[rnd(3)].postMessage({ port: port2, hops: 3, data: new Uint8Array(1000).fill(7) }, [port2]);
          port1.postMessage('early');
        }
        for (const w of workers) w.on('message', (m) => {
          assert.strictEqual(m.data.length, 1000);
          assert.ok(m.data.every((x) => x === 7));
          if (m.hops > 0) workers[rnd(3)].postMessage({ ...m, hops: m.hops - 1 }, [m.port]); else m.port.postMessage('home');
        });
        await sleep(rnd(40));
        await workers[0].terminate();
        await sleep(rnd(10));
        await Promise.all(workers.map((w) => w.terminate()));
        for (const { port1 } of channels) port1.close();
      }
      return n;
    },
    worker() {
      parentPort.on('message', (m) => { m.port.postMessage('from a worker'); receiveMessageOnPort(m.port); parentPort.postMessage(m, [m.port]); });
    },
  },
  broadcast: {
    async main(until, start) {
      let n = 0, bad = null;
      const say = (k) => ({ m: new Map([['k', 'x'.repeat(k)]]), k, big: 2n ** 200n });
      while (Date.now() < until) {
        const both = [new BroadcastChannel('death'), new BroadcastChannel('death')];
        for (const c of both) c.onmessage = ({ data }) => { n++; if (data.m.get('k').length !== data.k || data.big !== 2n ** 200n) bad = data; };
        const workers = [0, 1, 2, 3].map(() => start({}));
        for (let i = 0; i < 10; i++) { both[0].postMessage(say(i)); await sleep(rnd(8)); if (!rnd(3)) workers[rnd(4)].terminate(); }
        await Promise.all(workers.map((w) => w.terminate()));
        for (const c of both) c.close();
        assert.strictEqual(bad, null);
      }
      return n;
    },
    worker() {
      const say = (k) => ({ m: new Map([['k', 'y'.repeat(k)]]), k, big: 2n ** 200n });
      const b = new BroadcastChannel('death');
      b.onmessage = ({ data }) => { if (data.k < 500) b.postMessage(say(data.k + 501)); };
      setInterval(() => { const c = new BroadcastChannel('death'); c.postMessage(say(0)); c.close(); }, 1);
    },
  },
  locks: {
    async main(until, start) {
      let n = 0, held = 0;
      while (Date.now() < until) {
        const workers = [0, 1, 2].map(() => start({}));
        for (let i = 0; i < 6; i++) {
          await sleep(rnd(6));
          await inTime(locks.request('death', async () => { n++; assert.strictEqual(held++, 0); await sleep(rnd(2)); held--; }), 10000, 'the lock did not come');
          if (!rnd(3)) await workers[rnd(3)].terminate();
        }
        await Promise.all(workers.map((w) => w.terminate()));
        assert.strictEqual((await locks.query()).held.length, 0);
      }
      return n;
    },
    async worker() {
      for (;;) {
        await locks.request('death', { mode: rnd(2) ? 'exclusive' : 'shared' }, () => sleep(rnd(3)));
        const given = new AbortController();
        locks.request('death', { signal: given.signal }, () => {}).catch(() => {});
        if (rnd(2)) given.abort();
        locks.request('death', { ifAvailable: true }, () => {});
      }
    },
  },
  waits: {
    async main(until, start) {
      let n = 0;
      while (Date.now() < until) {
        const words = new Int32Array(new SharedArrayBuffer(64)), all = [];
        const workers = [0, 1, 2, 3].map((i) => start({ words, blocks: i % 2 === 1 }));
        for (let i = 0; i < 10; i++) {
          const r = Atomics.waitAsync(words, 0, 0, 200);
          if (r.async) all.push(r.value);
          await sleep(rnd(6));
          Atomics.notify(words, 0, 1);
          if (!rnd(3)) workers[rnd(4)].terminate();
          if (!rnd(4)) Atomics.wait(words, 1, 0, 2);
        }
        await Promise.all(workers.map((w) => w.terminate()));
        Atomics.notify(words, 0);
        for (const r of await Promise.all(all)) { assert.ok(r === 'ok' || r === 'timed-out'); n++; }
        assert.strictEqual(Atomics.notify(words, 0), 0, 'dead threads still wait');
      }
      return n;
    },
    worker({ words, blocks }) {
      if (blocks) for (;;) Atomics.wait(words, 0, 0);
      const again = () => { const r = Atomics.waitAsync(words, 0, 0, 50); if (r.async) r.value.then(again); };
      for (let i = 0; i < 20; i++) again();
      setInterval(() => {}, 1000);
    },
  },
  flood: {
    async main(until, start) {
      let n = 0, bad = null;
      while (Date.now() < until) {
        // (no more is on its way than the other side can bear, however slow it is)
        const read = new Int32Array(new SharedArrayBuffer(8)), w = start({ read }, { stdout: true, stderr: true, env: SHARE_ENV });
        let sent = 0;
        w.on('message', (m) => { n++; Atomics.add(read, 0, 1); if (m.bytes.byteLength !== 100000 || m.text.length !== 5000 || m.o.o.o.z !== 1) bad = m; });
        w.stdout.resume();
        const timer = setInterval(() => {
          if (sent - Atomics.load(read, 1) > 50) return;
          sent++;
          const bytes = new ArrayBuffer(50000);
          w.postMessage({ bytes, r: /x/g, e: new Error('q') }, [bytes]);
          assert.strictEqual(bytes.byteLength, 0);
          process.env[`DEATH${rnd(9)}`] = String(n);
        }, 1);
        await sleep(20 + rnd(60));
        const how = rnd(3);
        if (how === 2) w.terminate(); else w.postMessage(how ? 'exit' : 'throw');
        await new Promise((done) => w.once('exit', done));
        clearInterval(timer);
        w.postMessage('late');
        assert.strictEqual(bad, null);
      }
      return n;
    },
    worker({ read }) {
      let sent = 0;
      parentPort.on('message', (m) => {
        Atomics.add(read, 1, 1);
        if (m === 'exit') process.exit(3);
        if (m === 'throw') throw new Error('on purpose');
        assert.ok(m.bytes.byteLength === 50000 && m.e instanceof Error && m.r instanceof RegExp);
      });
      setInterval(() => {
        if (sent - Atomics.load(read, 0) > 50) return;
        for (let i = 0; i < 4; i++) { sent++; const bytes = new ArrayBuffer(100000); parentPort.postMessage({ bytes, text: 'ä'.repeat(5000), o: { o: { o: { z: 1 } } } }, [bytes]); }
        console.log('t'.repeat(3000));
        delete process.env[`DEATH${rnd(9)}`];
        Object.keys(process.env);
      }, 1);
    },
  },
  nested: {
    async main(until, start) {
      let n = 0;
      while (Date.now() < until) {
        const w = start({ deep: 3 });
        if (rnd(3)) await new Promise((done) => { w.once('message', done); w.once('exit', done); });
        await sleep(rnd(20));
        await w.terminate();
        n++;
      }
      return n;
    },
    worker({ deep }) {
      if (deep === 0) { parentPort.postMessage('up'); for (;;); }
      const w = new Worker(url, { argv: [], workerData: { kind: 'nested', data: { deep: deep - 1 }, seed: rnd(1e9) } });
      w.on('message', (m) => parentPort.postMessage(m));
      if (!rnd(3)) setTimeout(() => process.exit(), rnd(30));
    },
  },
  growth: {
    async main(until, start) {
      let n = 0;
      while (Date.now() < until) {
        const memory = new WebAssembly.Memory({ initial: 1, maximum: 300, shared: true }), done = new Int32Array(new SharedArrayBuffer(4));
        const bytes = new SharedArrayBuffer(4096, { maxByteLength: 300 * 4096 });
        const ends = [0, 1, 2, 3].map(() => new Promise((end) => start({ memory, bytes, done }).once('exit', end)));
        for (let i = 1; i < 300; i++) {
          memory.grow(1);
          bytes.grow((i + 1) * 4096);
          assert.strictEqual(memory.buffer.byteLength, (i + 1) * 65536);
          if (i % 20 === 0) await sleep(1);
        }
        Atomics.store(done, 0, 1);
        await Promise.all(ends);
        assert.strictEqual(new Int32Array(memory.buffer)[64], 4 * 50000);
        assert.strictEqual(new Int32Array(bytes)[5], 4 * 50000);
        n++;
      }
      return n;
    },
    worker({ memory, bytes, done }) {
      const { sum, last, inc } = new WebAssembly.Instance(new WebAssembly.Module(MEMORY), { m: { m: memory } }).exports;
      const words = new Int32Array(bytes), all = new Uint8Array(bytes);
      let most = 0;
      for (let i = 0; i < 50 || !Atomics.load(done, 0); i++) {
        const length = memory.buffer.byteLength;
        assert.ok(length >= most);
        most = length;
        assert.strictEqual(last(), 77);
        sum(length - 4096, length);
        assert.throws(() => sum(300 * 65536 - 8, 300 * 65536 + 8), WebAssembly.RuntimeError);
        const n = all.length;
        all[n - 1] = 1;
        assert.strictEqual(all[n - 1], 1);
        assert.ok(words.length * 4 <= bytes.byteLength);
        if (i < 50) { inc(256, 1000); for (let k = 0; k < 1000; k++) Atomics.add(words, 5, 1); }
      }
    },
  },

  /** What lies in messages that nobody receives, or belonged to a thread that is gone: it is given back, and what did arrive is whole. */
  leftovers: {
    async main(until, start) {
      const size = 1 << 20, spare = 2 * size + 65536;
      const stuff = (n) => {
        const own = new ArrayBuffer(size), shared = new SharedArrayBuffer(size), memory = new WebAssembly.Memory({ initial: 16, maximum: 17, shared: true });
        for (const b of [own, shared, memory.buffer]) new Uint8Array(b).fill(n);
        return { n, own, shared, memory, copied: new Uint8Array(65536).fill(n) };
      };
      const isWhole = ({ n, own, shared, memory, copied }) => { for (const b of [own, shared, memory.buffer, copied.buffer]) { const at = new Uint8Array(b); for (const i of [0, 1, rnd(at.length), at.length - 1]) assert.strictEqual(at[i], n); } };
      const send = (to, ...more) => { const x = stuff(rnd(256)); to.postMessage([x, ...more], [x.own, ...more]); };
      const over = (w) => new Promise((done) => w.once('exit', done));
      const ways = [
        // no end of the channel is held any longer
        () => { const { port1 } = new MessageChannel(); send(port1); },
        // each end of two channels lies in a message of the other one, or in one of its own
        () => { const a = new MessageChannel(), b = new MessageChannel(); send(a.port1, b.port1); send(b.port2, a.port2); },
        () => { const a = new MessageChannel(); send(a.port2, new MessageChannel().port1); a.port2.close(); },
        // a worker is stopped before it has read them, with the port of a channel whose other end is here and learns of it
        async () => {
          const w = start({ how: 'busy' }), { port1, port2 } = new MessageChannel(), closed = new Promise((done) => port1.once('close', done));
          await new Promise((done) => w.once('message', done));
          send(w); send(w, port2); send(port1);
          await sleep(rnd(10));
          await Promise.all([w.terminate(), closed]);
        },
        // a worker ends right after it has given all away, or in the midst of it
        async () => {
          const w = start({ how: 'giving', stop: rnd(4) === 0 }), got = [], end = over(w);
          w.on('message', (x) => got.push(x));
          await end;
          globalThis.gc?.();
          got.forEach(isWhole);
          assert.strictEqual(got.length, 6);
        },
        async () => { const w = start({ how: 'busy' }), got = []; w.on('message', (x) => got.push(x)); send(w); await sleep(rnd(60)); await w.terminate(); for (const x of got) if (x !== 'here') isWhole(x); },
        // it dies with one end of a stream
        async () => {
          const w = start({ how: 'stream' }), end = over(w);
          const from = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1000)); } }), to = new WritableStream();
          w.postMessage([from, to], [from, to]);
          assert.strictEqual(await end, 0);
        },
        // finalizers that would run in a thread which ends
        async () => { const w = start({ how: 'finalizers' }); assert.strictEqual(await over(w), 0); },
      ];
      let n = 0, most = 0;
      for (; n < 3 * ways.length || Date.now() < until; n++) {
        await ways[n % ways.length]();
        if (n % ways.length !== 0) continue;
        globalThis.gc?.();
        await sleep(1);
        if (n < 2 * ways.length) most = process.memoryUsage().rss; else assert.ok(process.memoryUsage().rss < most + 120 * spare, `${process.memoryUsage().rss >> 20} MB after ${n} rounds, and ${most >> 20} MB before`);
      }
      return n;
    },
    worker({ how, stop }) {
      if (how === 'busy') { parentPort.on('message', () => {}); parentPort.postMessage('here'); for (;;); }
      if (how === 'giving') {
        for (let n = 1; n < 7; n++) {
          const own = new ArrayBuffer(1 << 20), shared = new SharedArrayBuffer(1 << 20), memory = new WebAssembly.Memory({ initial: 16, maximum: 17, shared: true }), copied = new Uint8Array(65536);
          for (const b of [own, shared, memory.buffer, copied.buffer]) new Uint8Array(b).fill(n);
          parentPort.postMessage({ n, own, shared, memory, copied }, [own]);
        }
        if (stop) process.exit(0);
      }
      if (how === 'stream') parentPort.on('message', async ([from, to]) => { const r = from.getReader(), w = to.getWriter(); for (let i = 0; i < 5; i++) w.write((await r.read()).value); process.exit(0); });
      if (how === 'finalizers') {
        // (not without end: where collections are frequent, the thread would live on and on)
        let again = 3000; const r = new FinalizationRegistry((x) => { parentPort.postMessage(new Array(100).fill(x)); if (again-- > 0) r.register({}, x); });
        for (let i = 0; i < 1000; i++) r.register({ i }, i); const weak = new WeakRef([1]); setImmediate(() => weak.deref());
        process.on('exit', () => { globalThis.gc?.(); for (let i = 0; i < 1000; i++) r.register([i], i); globalThis.gc?.(); });
      }
    },
  },
};

async function between(kind, o) {
  const alive = new Set(), bad = [];
  const start = (data, more) => {
    const w = new Worker(url, { argv: [], workerData: { kind, data, seed: rnd(1e9) }, ...more });
    alive.add(w);
    w.setMaxListeners(0);
    w.on('exit', () => alive.delete(w));
    w.on('error', (e) => { if (e?.message !== 'on purpose') wrong(bad, `${kind}: error in a worker: ${String(e?.stack ?? e)}`); });
    return w;
  };
  let n = 0;
  try {
    n = await inTime(BETWEEN[kind].main(Date.now() + o.seconds * 1000, start), o.seconds * 1000 + 2 * o.patience, `${kind}: did not come to its end with ${alive.size} workers`);
    await inTime(Promise.all([...alive].map((w) => w.terminate())), o.patience, `${kind}: ${alive.size} workers did not end`);
  } catch (e) { wrong(bad, `${kind}: ${e.stack}`); }
  return [`${kind} ${n}`, bad];
}

// ----

if (isMainThread) {
  const o = { bin: path.join(import.meta.dirname, '..', 'bode'), seconds: 5, jobs: 3, seed: Date.now() % 1e6, patience: 15000 }, names = [], a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--bin') o.bin = a[++i]; else if (a[i] === '--here') o.bin = null; else if (a[i].slice(2) in o && a[i].startsWith('--')) o[a[i].slice(2)] = Number(a[++i]);
    else if (a[i] in WORK || a[i] in BETWEEN) names.push(a[i]);
    else { console.error(`threaddeath: unknown ${a[i]}`); process.exit(2); }
  }
  if (o.bin) {
    const args = ['--expose-gc', url.pathname, '--here', '--seconds', o.seconds, '--jobs', o.jobs, '--seed', o.seed, '--patience', o.patience, ...names].map(String);
    process.exit(spawnSync(o.bin, args, { stdio: 'inherit' }).status ?? 1);
  }
  state = o.seed;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'threaddeath-')), all = [];
  fs.writeFileSync(path.join(folder, 'large'), Buffer.alloc(3e7, 'some text '));
  const count = (what) => fs.readdirSync(`/proc/self/${what}`).length;
  const work = names.length ? names.filter((n) => n in WORK) : Object.keys(WORK), pairs = names.length ? names.filter((n) => n in BETWEEN) : Object.keys(BETWEEN);
  const tell = ([text, bad]) => { console.log(text); all.push(...bad); };
  console.log(`seed ${o.seed}`);
  try {
    all.push(...(await between('nested', { ...o, seconds: 0.1 }))[1]);
    const before = count('fd');
    if (work.length) tell(await endWork(work, { ...o, seconds: o.seconds * 3 }, folder));
    for (const kind of pairs) tell(await between(kind, o));
    // (shared memory has a descriptor until it is collected, and other shared memory is made)
    for (let i = 0; i < 3; i++) { globalThis.gc?.(); await sleep(60); structuredClone(new SharedArrayBuffer(8)); }
    if (count('fd') > before + 3) {
      const kinds = {};
      for (const f of fs.readdirSync('/proc/self/fd')) { let to = 'closed'; try { to = fs.readlinkSync(`/proc/self/fd/${f}`).replace(/\d+/g, 'N'); } catch {} kinds[to] = (kinds[to] ?? 0) + 1; }
      wrong(all, `${count('fd') - before} descriptors are left: ${JSON.stringify(kinds)}`);
    }
    console.log(`seed ${o.seed}: ${all.length ? `${all.length} failed` : 'all right'}, ${count('fd')} descriptors, ${count('task')} threads, ${process.memoryUsage().rss >> 20} MB`);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
  process.exit(all.length ? 1 : 0);
} else {
  state = workerData.seed;
  BETWEEN[workerData.kind].worker(workerData.data);
}
