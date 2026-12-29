// What the test suites of packages found (tools/suitetest.mjs), each in a few lines.
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm'), zlib = require('node:zlib');
const checks = {
  'a context has its own Error.prepareStackTrace, and else that of the program'() {
    const context = vm.createContext({}), run = (code) => vm.runInContext(code, context);
    assert.strictEqual(run('Error.prepareStackTrace = (e, sites) => sites; Array.isArray(new Error("x").stack)'), true);
    assert.strictEqual(run('{ const o = {}; Error.captureStackTrace(o); Array.isArray(o.stack); }'), true);
    assert.ok(Array.isArray(run('new Error("read outside")').stack));
    assert.strictEqual(typeof new Error('of the program').stack, 'string');
    run('delete Error.prepareStackTrace');
    Error.prepareStackTrace = () => 'the program';
    assert.strictEqual(run('new Error("x").stack'), 'the program');
    delete Error.prepareStackTrace;
  },
  async 'a promise keeps more than three properties of its own, added where other objects get them too'() {
    const names = ['on', 'once', 'off', 'json', 'buffer', 'text'];
    const kinds = [() => ({}), () => new Map(), () => class {}, () => [], () => ({ a: 1 }), () => ({ b: 1 }), () => ({ c: 1 }), () => ({ d: 1, e: 2 }), () => function () {}.bind()];
    const dress = (o) => { o.on = 'on'; o.once = 'once'; o.off = 'off'; o.json = 'json'; o.buffer = 'buffer'; o.text = 'text'; return o; };
    for (let i = 0; i < 3000; i++) {
      for (const make of kinds) dress(make());
      let done;
      const p = dress(new Promise((resolve) => { done = resolve; })), seen = [];
      p.then(() => seen.push(1));
      p.then(() => seen.push(2));
      done();
      await p;
      assert.deepStrictEqual([...names.map((name) => p[name]), ...seen], [...names, 1, 2]);
    }
  },
  'process.versions takes more names, as programs do that pass for Electron'() {
    process.versions.electron = '1.2.3';
    assert.strictEqual(process.versions.electron, '1.2.3');
    assert.ok(delete process.versions.electron);
    assert.throws(() => { process.versions.node = '1'; }, TypeError);
    assert.throws(() => { process.release.name = 'other'; }, TypeError);
  },
  'patterns that begin with ^ in all alternatives look only at the start'() {
    const long = 'ab'.repeat(200000);
    for (const [re, found] of [[/^x|^y/, false], [/^(?:x|ab)/, true], [/(?:^x|^ {0,3}ab)/, true], [/^x|b/, true], [/(?:^x)?b/, true], [/(?=^)x|^y/, false], [/(?:^|b)a/, true]]) assert.strictEqual(re.test(long), found, `${re}`);
    assert.deepStrictEqual('a\nb'.match(/^a|^b/gm), ['a', 'b']);
    assert.deepStrictEqual('aab'.replace(/^a|^b/g, '-'), '-ab');
    assert.strictEqual(/(?m:^)b|^x/.test('a\nb'), true);
    const start = performance.now();
    for (let i = 0; i < 2000; i++) /^x|^\d+/.test(long);
    assert.ok(performance.now() - start < 2000, 'takes too long');
  },
  'split with a limit'() {
    const tries = [['a,b,c', ','], ['a,b,c', ''], ['', ','], ['', ''], ['a--b--c--', '--'], ['abc', 'x'], [',,', ',']];
    for (const [text, by] of tries) for (const most of [0, 1, 2, 3, 4, 1.9, -1, 2 ** 32 + 1, undefined]) {
      assert.deepStrictEqual(text.split(by, most), text.split(by).slice(0, most === undefined ? undefined : most >>> 0), `${text} ${by} ${most}`);
    }
    assert.strictEqual(Array.from({ length: 100 }, (_, i) => i).join().split(',', 70).length, 70);
  },
  async 'zlib: a write of nothing between two flushes makes the second one count'() {
    const z = zlib.createDeflateRaw(), out = [], { Z_SYNC_FLUSH } = zlib.constants;
    z.on('data', (d) => out.push(d));
    for (const step of [(f) => z.write('data', f), (f) => z.flush(Z_SYNC_FLUSH, f), (f) => z.write(Buffer.alloc(0), f), (f) => z.flush(Z_SYNC_FLUSH, f), (f) => z.flush(Z_SYNC_FLUSH, f)]) await new Promise(step);
    assert.strictEqual(Buffer.concat(out).toString('hex'), '4a492c4904000000ffff000000ffff');
  },
  async 'a blob over a file is read later than it is asked for'() {
    const file = path.join(os.tmpdir(), `bode-blob-${process.pid}`);
    fs.writeFileSync(file, Buffer.alloc(200000, 1));
    try {
      assert.strictEqual((await (await fs.openAsBlob(file)).arrayBuffer()).byteLength, 200000);
      const read = (await fs.openAsBlob(file)).arrayBuffer();
      fs.writeFileSync(file, 'other');
      await assert.rejects(read, { name: 'NotReadableError' });
    } finally { fs.unlinkSync(file); }
  },
  async 'the library goes on when a program replaces global functions and classes'() {
    const names = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'Promise', 'Map', 'Set', 'WeakMap', 'Array', 'Object', 'Symbol', 'Date', 'Error', 'Reflect', 'Number', 'Math', 'Uint8Array', 'Function'];
    const real = Object.fromEntries(names.map((n) => [n, globalThis[n]])), { defineProperty, getOwnPropertyDescriptor } = Object;
    const old = names.map((n) => getOwnPropertyDescriptor(globalThis, n));
    const http = require('node:http'), { execFile } = require('node:child_process'), later = real.setTimeout;
    const work = (done, fail) => {
      const server = http.createServer((q, r) => { r.setTimeout(1000); r.end('hello'); }).listen(0, () => {
        http.get({ port: server.address().port, timeout: 1000 }, (r) => {
          let text = '';
          r.on('data', (d) => { text += d; }).on('end', () => { server.close(); execFile(process.execPath, ['-p', '1+1'], { timeout: 60000 }, (e, out) => { if (e) fail(e); else done([text, `${out}`.trim()]); }); });
        }).on('error', fail);
      });
    };
    const result = await new Promise((done, fail) => {
      names.forEach((n) => defineProperty(globalThis, n, { __proto__: null, configurable: true, writable: true, value() { throw new real.Error(`${n} of the program`); } }));
      const back = (f) => (x) => { names.forEach((n, i) => defineProperty(globalThis, n, old[i])); f(x); };
      later(() => { work(back(done), back(fail)); }, 1);
    });
    assert.deepStrictEqual(result, ['hello', '2']);
  },
};
(async () => { for (const [name, check] of Object.entries(checks)) { try { await check(); } catch (e) { process.exitCode = 1; console.log(`${name}: ${e.stack}`); } } })();
