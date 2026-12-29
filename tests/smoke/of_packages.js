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
  'the ends of texts in UTF-16, and a byte order mark that is none'() {
    const ends = (encoding, bytes) => { const d = new TextDecoder(encoding); return [d.decode(Uint8Array.from(bytes), { stream: true }), d.decode()]; };
    assert.deepStrictEqual(ends('utf-16le', [0x3e, 0xd9, 0x3d]), ['', '\ufffd']);
    assert.deepStrictEqual(ends('utf-16le', [0x41, 0, 0x3d]), ['A', '\ufffd']);
    assert.deepStrictEqual(ends('gb18030', [0x84, 0x31, 0x95, 0x33, 0x41]), ['\ufeffA', '']);
  },
  'clocks go on changing in the far future'() {
    const { execFileSync } = require('node:child_process');
    const code = 'for (const y of [1800, 2030, 2095, 2100, 2285, 2300, 6001, 99213]) { console.log(y, new Date(y, 0, 1).getTimezoneOffset(), new Date(y, 6, 1).getTimezoneOffset()); }';
    const run = (TZ) => `${execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TZ } })}`.trim().split('\n').map((l) => l.split(' ').slice(1).join());
    assert.deepStrictEqual(run('America/New_York'), ['296,296', ...Array(7).fill('300,240')]);
    assert.deepStrictEqual(run('Australia/Sydney').slice(1), Array(7).fill('-660,-600'));
  },
  async 'fetch sends what a socket takes, and leaves empty parts out'() {
    const http = require('node:http'), server = http.createServer((q, r) => { let t = ''; q.setEncoding('latin1').on('data', (d) => { t += d; }).on('end', () => r.end(t)); });
    await new Promise((done) => server.listen(0, done));
    const post = async (body) => (await fetch(`http://localhost:${server.address().port}/`, { method: 'POST', body, duplex: 'half' })).text();
    const parts = ['a', '', new Uint8Array(0), new Uint16Array([0x4142]), 'b'];
    assert.strictEqual(await post(new ReadableStream({ start(c) { for (const p of parts) c.enqueue(p); c.close(); } })), 'aBAb');
    assert.strictEqual(await post((async function* () { yield* ['a', '', new Uint8Array(0), 'b']; })()), 'ab');
    await assert.rejects(post((async function* () { yield null; })()), (e) => e.cause instanceof TypeError);
    server.close();
    server.closeAllConnections();
  },
  async 'a worker has nothing of the channel to a parent process'() {
    const { Worker } = require('node:worker_threads');
    const code = "require('worker_threads').parentPort.postMessage(['channel', 'connected', 'send', 'disconnect'].filter((k) => k in process));";
    const seen = (options) => new Promise((done, fail) => { new Worker(code, { eval: true, ...options }).on('message', done).on('error', fail); });
    assert.deepStrictEqual(await seen(), []);
    assert.deepStrictEqual(await seen({ env: { NODE_CHANNEL_FD: '3' } }), ['channel', 'connected', 'send', 'disconnect']);
  },
  'a Map of many large numbers, and -0n'() {
    const m = new Map(Array.from({ length: 100000 }, (_, i) => [2n ** 62n + BigInt(i), i]));
    assert.strictEqual(m.get(2n ** 62n + 77n), 77);
    assert.ok(new Set([0n]).has(-0n) && !new Set([1n]).has(-1n) && !new Set([1n]).has(1));
  },
  async 'a library can stand in for the network at the handle of a socket'() {
    const net = require('node:net'), socket = new net.Socket(), seen = [];
    socket.once('connectionAttempt', (...args) => {
      seen.push(args);
      const handle = socket._handle;
      handle.connect = (req, address, port) => { seen.push([address, port]); process.nextTick(() => req.oncomplete(0, handle, req, true, true)); return 0; };
      handle.readStart = () => 0;
      handle.getpeername = (out) => { Object.assign(out, { address: '192.0.2.1', port: 7, family: 'IPv4' }); return 0; };
      handle.shutdown = () => 1;
    });
    socket.connect(7, '127.0.0.1');
    await new Promise((done) => { socket.on('connect', done); });
    seen.push(socket.remoteAddress);
    const closed = new Promise((done) => { socket.on('close', done); });
    socket.resume();
    socket.push(null);
    socket.end();
    await closed;
    assert.deepStrictEqual(seen, [['127.0.0.1', 7, 4], ['127.0.0.1', 7], '192.0.2.1']);
  },
  async 'toArray and map of a stream read from it at once'() {
    const { Readable } = require('node:stream');
    for (const read of [(r) => r.toArray(), (r) => r.map((x) => x).toArray(), (r) => r.reduce((a, x) => a + x, '').then((x) => [x])]) {
      const r = new Readable({ read() {}, encoding: 'utf8' });
      r.resume();
      const all = read(r);
      r.push('x');
      r.push(null);
      assert.deepStrictEqual(await all, ['x']);
    }
  },
  'util.getCallSites gives ten'() {
    const deep = (n) => (n ? deep(n - 1) : require('node:util').getCallSites().length);
    assert.strictEqual(deep(20), 10);
  },
  'dates that people write'() {
    const same = (text, ...parts) => assert.strictEqual(Date.parse(text), parts.length ? new Date(...parts).getTime() : NaN, text);
    same('2018-4-1 1:1:1:223', 2018, 3, 1, 1, 1, 1, 223);
    same('1/2/3 4:5 pm', 2003, 0, 2, 16, 5);
    same('2020-01-02 ', 2020, 0, 2);
    same('Sept 5 99, 10:11:12.5', 1999, 8, 5, 10, 11, 12, 500);
    same('12 (of (the)) March 2001 24:00', 2001, 2, 13);
    same('2020-01-02T25:00');
    same('1 2 3 4');
    same('April 32 2000');
    assert.strictEqual(Date.parse('Mar 1 2000 EST'), Date.UTC(2000, 2, 1, 5));
    assert.strictEqual(Date.parse('Mar 1 2000 10:00 GMT+0130'), Date.UTC(2000, 2, 1, 8, 30));
    for (const text of ['1/1/2000 1:1:1.123456789012345678901234567890', ')2000', '9'.repeat(400), 'a:99999999999:9 +99999999999']) Date.parse(text);
  },
  'times with seconds and the name of the zone, as each language has them'() {
    const at = (locale, more) => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: 'numeric', second: 'numeric', timeZone: 'UTC', ...more }).format(new Date(Date.UTC(1982, 4, 25, 9, 23, 4)));
    assert.strictEqual(at('fr', { timeZoneName: 'short' }), '9:23:04 UTC');
    assert.strictEqual(at('es', { timeZoneName: 'long' }), '9:23:04 (tiempo universal coordinado)');
  },
  async 'the library does not take what a program adds to Object.prototype for its own'() {
    const http = require('node:http'), server = http.createServer((req, res) => { let n = 0; req.on('data', (d) => { n += d.length; }); req.on('end', () => res.end(`${n} ${req.headers.b}`)); });
    await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
    const url = `http://127.0.0.1:${server.address().port}/`, warnings = [], warned = (w) => { warnings.push(w); };
    process.on('warning', warned);
    Object.defineProperty(Object.prototype, 'added', { value: { by: 'program' }, enumerable: true, configurable: true });
    try {
      assert.strictEqual(await (await fetch(url, { headers: { b: 'c' } })).text(), '0 c');
      const agent = new http.Agent({ keepAlive: true });
      for (let i = 0; i < 2; i++) assert.strictEqual(await new Promise((done, failed) => { http.get(url, { agent }, (res) => { res.setEncoding('utf8').on('data', done); }).on('error', failed); }), '0 undefined');
      agent.destroy();
      new TextDecoder('gbk').decode(new Uint8Array(2));
      new CloseEvent('close');
      require('node:tls');
    } finally { delete Object.prototype.added; }
    // a body that waits for the other side many times
    let left = 100;
    const body = new ReadableStream({ async pull(c) { if (left-- === 0) c.close(); else { await new Promise(setImmediate); c.enqueue(new Uint8Array(200000)); } } });
    assert.strictEqual(await (await fetch(url, { method: 'POST', body, duplex: 'half' })).text(), '20000000 undefined');
    await new Promise(setImmediate);
    process.off('warning', warned);
    assert.deepStrictEqual(warnings.filter((w) => w.name === 'MaxListenersExceededWarning'), []);
    server.closeAllConnections();
    server.close();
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
  'names of a pattern in catch cannot be read before they are bound'() {
    const early = { name: 'ReferenceError', message: "Cannot access 'a' before initialization" };
    assert.throws(() => { try { throw 42; } catch ({ [a]: a }) { return a; } }, early);
    assert.throws(() => { try { throw { b: 1 }; } catch ({ x = a, a }) { return x; } }, early);
    assert.throws(() => { try { throw {}; } catch ({ x = eval('a'), a }) { return x; } }, early);
    assert.throws(() => { try { throw {}; } catch ({ x = (a = 3), a }) { return x; } }, early);
    const read = (e) => { try { throw e; } catch ([x = () => a, a = 5, b = a]) { return [x(), a, b]; } };
    for (let i = 0; i < 300; i++) assert.deepStrictEqual(read([undefined, i]), [i, i, i]);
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
  /** undici: an answer that refuses a request early ends before the other side can object to the body that never came. */
  async 'an early answer over HTTP/2'() {
    // made for this test alone
    const key = '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgMJmg+eXuWBvmFv/f\nrYsGndwaWPWcmUlfAq4xwvUDHQuhRANCAAQUVus/0DTGjUMFw78fvMrRyv1thPtF\nclQPj7KPfo7cO6/JaK9FTEegYY9+ap8KR+DI145j7UY56V1vbSpZ+0+h\n-----END PRIVATE KEY-----', cert = '-----BEGIN CERTIFICATE-----\nMIIBfjCCASWgAwIBAgIUM0hgqtqoMmrayTkf1iH4ylaVh8owCgYIKoZIzj0EAwIw\nFDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIyOTExNTIyOVoYDzIxMjYxMjA1\nMTE1MjI5WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjO\nPQMBBwNCAAQUVus/0DTGjUMFw78fvMrRyv1thPtFclQPj7KPfo7cO6/JaK9FTEeg\nYY9+ap8KR+DI145j7UY56V1vbSpZ+0+ho1MwUTAdBgNVHQ4EFgQUXXTP2mJdD2Qp\nGn6J7K5wRNvOAhkwHwYDVR0jBBgwFoAUXXTP2mJdD2QpGn6J7K5wRNvOAhkwDwYD\nVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNHADBEAiBUt9j0jn0PqzdjbCqCCTW2\nj7HZEDMGdIcIfi+opE/zTwIgEtq6W2loZKYm3tYtgcUgPM62DSowe2+GBGha8u1z\ndsU=\n-----END CERTIFICATE-----';
    const http2 = require('http2'), { once } = require('events');
    const server = http2.createSecureServer({ key, cert }, () => {});
    server.on('checkContinue', (request, response) => { response.writeHead(401); response.end('denied'); });
    await once(server.listen(0), 'listening');
    const client = http2.connect(`https://localhost:${server.address().port}`, { rejectUnauthorized: false });
    const stream = client.request({ ':method': 'POST', 'content-length': '1024', 'expect': '100-continue' }, { endStream: false });
    let text = '';
    stream.on('response', () => stream.end());
    stream.setEncoding('utf8').on('data', (d) => { text += d; });
    await once(stream, 'close');
    assert.deepStrictEqual([text, stream.rstCode], ['denied', 0]);
    client.destroy();
    server.close();
  },
  /** undici: a table with wide signs. */
  'the width of signs'() {
    const { Console } = require('console'), { Writable } = require('stream');
    let out = '';
    new Console(new Writable({ write(c, e, done) { out += c; done(); } })).table(['\u274c', '\u00a9', 'e\u0301', '\u{1f600}', '\u6f22']);
    assert.deepStrictEqual(out.split('\n').slice(3, 8).map((l) => l.slice(l.lastIndexOf("'") + 1)), ['   \u2502', '    \u2502', '    \u2502', '   \u2502', '   \u2502']);
  },
  /** undici: the URL of a blob with a fragment. */
  'URLs of blobs'() {
    const { resolveObjectURL, Blob } = require('buffer'), url = URL.createObjectURL(new Blob(['abc']));
    assert.deepStrictEqual([url, `${url}#a`, `${url}?b`, `${url}/c`, 'blob:x', 'no'].map((u) => resolveObjectURL(u)?.size), [3, 3, 3, undefined, undefined, undefined]);
    URL.revokeObjectURL(`${url}#a`);
    assert.strictEqual(resolveObjectURL(url), undefined);
  },
  /** execa: messages between processes say what cannot be sent. */
  'what cannot be cloned'() {
    const v8 = require('v8'), text = new Intl.Segmenter().segment('ab');
    class Mine extends WeakMap {}
    const all = [
      [new Intl.Collator(), '#<Collator>'], [new Intl.DateTimeFormat(), '#<DateTimeFormat>'], [new Intl.Locale('en'), '[object Intl.Locale]'], [text, '#<Object>'],
      [text[Symbol.iterator](), '[object Segmenter String Iterator]'],
      [new DisposableStack(), '#<DisposableStack>'], [globalThis, '#<Object>'], [Iterator.from({ next() {} }), '[object Object]'], [[1].values().map((x) => x), '[object Iterator Helper]'],
      [[1].values(), '[object Array Iterator]'], [(function* () {})(), '[object Generator]'], [(async function* () {})(), '[object AsyncGenerator]'],
      [new Mine(), '#<Mine>'], [Object.setPrototypeOf(new WeakMap(), null), '[object WeakMap]'], [Object.assign(new WeakMap(), { toString() { return 'x'; } }), '[object WeakMap]'],
      [new Proxy(new Mine(), {}), '#<Mine>'], [new Proxy(function a() { return 1; }, {}), 'function a() { return 1; }'], [new Proxy([], {}), '[object Array]'],
    ];
    for (const [value, name] of all) {
      for (const [copy, kind] of [[structuredClone, 'DataCloneError'], [v8.serialize, 'Error']]) {
        for (const v of [value, { a: [value] }]) assert.throws(() => copy(v), { name: kind, message: `${name} could not be cloned.` });
      }
    }
    assert.deepStrictEqual(structuredClone(Object.create(DisposableStack.prototype)), {});
  },
  /** execa: what spawnSync() takes and gives. */
  'the limits of spawnSync'() {
    const { spawnSync, spawn } = require('child_process'), { Readable } = require('stream');
    const run = (code, options) => { const r = spawnSync('sh', ['-c', code], options); return [r.error?.code, ...r.output.map((o) => o && o.length)]; };
    const both = 'printf abcdef; printf abcdef >&2';
    assert.deepStrictEqual(run(both, { maxBuffer: 11 }), ['ENOBUFS', null, 6, 6]);
    assert.deepStrictEqual(run(both, { maxBuffer: 12 }), [undefined, null, 6, 6]);
    assert.deepStrictEqual(run(both, { maxBuffer: 0 }), [undefined, null, 6, 6]);
    assert.throws(() => spawnSync('true', { stdio: ['pipe', new Readable()] }), { code: 'ERR_INVALID_ARG_VALUE', message: /^The argument 'stdio' is invalid\. Received Readable \{\n {2}_events: \{/ });
    assert.throws(() => spawn('true', { stdio: ['pipe', 'text'] }), { code: 'ERR_INVALID_SYNC_FORK_INPUT' });
    assert.deepStrictEqual(run('true', { stdio: ['pipe', 'text', 'pipe'] }), [undefined, null, 0]);
  },
  /** execa: the streams of a child that could not start are there, and the other side of them is closed. */
  async 'a child that does not start'() {
    await new Promise((done) => setTimeout(done, 1));
    const start = () => require('child_process').spawn('true', { cwd: '/there/is/no/such/folder' }), child = start(), told = [], names = ['stdin', 'stdout', 'stderr'];
    for (const n of names) for (const e of ['end', 'finish', 'close']) child[n].on(e, () => told.push(`${n} ${e}`));
    child.stdout.resume(); child.stderr.resume();
    child.on('error', (e) => told.push(e.code));
    await Promise.all(names.map((n) => new Promise((done) => child[n].on('close', done))));
    assert.deepStrictEqual(told, ['ENOENT', 'stdout end', 'stdout finish', 'stderr end', 'stderr finish', 'stderr close', 'stdout close', 'stdin close']);
    const other = start().on('error', () => {});
    assert.strictEqual(await new Promise((done) => other.stdin.on('error', () => {}).write('abc', (e) => done(e.code))), 'EPIPE');
  },
  /** execa: the channel to a child closes with it, even if a child of that one goes on. */
  async 'the channel of a child is not for its children'() {
    const { spawn } = require('child_process'), { once } = require('events');
    const child = spawn(process.execPath, ['-e', "const c = require('child_process').spawn('sleep', ['60'], { stdio: 'ignore' }); process.send(c.pid);"], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    const [pid] = await once(child, 'message');
    child.kill('SIGKILL');
    const gone = await Promise.race([once(child, 'close').then(() => true), new Promise((done) => setTimeout(done, 20000, false).unref())]);
    process.kill(pid, 'SIGKILL');
    assert.strictEqual(gone, true);
  },
  /** What one turn of the loop closes is told in the opposite order, as in Node. */
  async 'the order in which sockets close'() {
    const net = require('net'), { once } = require('events'), server = net.createServer((c) => c.resume().on('error', () => {})), told = [], all = [];
    await once(server.listen(0), 'listening');
    for (let i = 0; i < 4; i++) { const c = net.connect(server.address().port); await once(c, 'connect'); c.on('close', () => told.push(i)); all.push(c); }
    for (const c of all) c.destroy();
    await once(all[0], 'close');
    assert.deepStrictEqual(told, [3, 2, 1, 0]);
    server.close();
  },
  /** lodash: who called a getter, a setter or a conversion. */
  'the caller of a function that an instruction runs'() {
    const sloppy = new Function(`
      const o = {}, got = [], name = (f) => f.caller && f.caller.name;
      Object.defineProperty(o, 'x', { get: function get() { return name(get); }, set: function set(v) { got.push(name(set)); } });
      const text = { toString: function convert() { return name(convert); } };
      (function reads() { got.push(o.x); const { x } = o; got.push(x); })();
      (function writes() { o.x = 1; })();
      (function joins() { got.push('' + text); })();
      (function inside(q) { got.push(q.x); })(o);
      (function maps() { got.push([1].map(function called() { return name(called); })[0]); })();
      (function strict() { 'use strict'; got.push(o.x); })();
      return got;`);
    assert.deepStrictEqual(sloppy(), ['reads', 'reads', 'writes', 'joins', 'inside', null, null]);
  },
  /** hapi: the message names the object that has the getter. */
  'functions in parentheses of TypeScript that are no parameters after all'() {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bode-ts-')), 'x.ts');
    fs.writeFileSync(file, `let p: any, q: any;
      const z = (p = function () { return class {}; }, q = class { a = () => 1 }, p);
      module.exports = [p.name, q.name, z.name, (q = () => class {}, () => 2).name];`);
    assert.deepStrictEqual(require(file), ['p', 'q', 'p', '']);
    fs.rmSync(path.dirname(file), { recursive: true });
  },
  /** fastify: an empty text as the body of a request whose method has none as a rule. */
  async 'the length of an empty body in fetch'() {
    const server = require('node:http').createServer((q, r) => r.end(String(q.headers['content-length'] ?? q.headers['transfer-encoding']))).listen(0, '127.0.0.1');
    await require('node:events').once(server, 'listening');
    const said = [];
    for (const [method, body] of [['REPORT', ''], ['DELETE', ''], ['DELETE', 'ab'], ['POST', ''], ['PROPFIND', '']]) said.push(await (await fetch(`http://127.0.0.1:${server.address().port}`, { method, body })).text());
    assert.deepStrictEqual(said, ['undefined', 'undefined', '2', '0', '0']);
    server.close();
    server.closeAllConnections();
  },
  'assignments to what has only a getter'() {
    class A { get x() { return 1; } }
    class B extends A {}
    const Unnamed = (() => class { get x() { return 1; } })();
    class C extends Unnamed {}
    for (const [o, key, name] of [[new B(), 'x', '#<A>'], [new C(), 'x', '[object Object]'], [new Uint8Array(1), 'length', '[object Object]'], [/a/, 'flags', '[object Object]'], [Symbol('s'), 'description', '[object Symbol]'], [new Map(), 'size', '#<Map>']]) {
      assert.throws(() => { o[key] = 1; }, { name: 'TypeError', message: `Cannot set property ${key} of ${name} which has only a getter` });
    }
    assert.throws(() => { 'abc'.length = 1; }, { message: "Cannot assign to read only property 'length' of string 'abc'" });
    assert.throws(() => { 'abc'.concat = 1; }, { message: "Cannot create property 'concat' on string 'abc'" });
  },
  /** jest: a module that another one asked for stays, while the others that it asked for are awaited. */
  'modules that are linked while the collector runs'() {
    const program = `const vm = require('vm'), wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
      const make = (name) => new vm.SyntheticModule([name], function () { this.setExport(name, name); });
      (async () => {
        const m = new vm.SourceTextModule("import { a } from 'a'; import { b } from 'b'; import { c } from 'c'; globalThis.sum = a + b + c;");
        await m.link(async (name) => { if (name !== 'a') { await wait(1); gc(); await wait(name === 'c' ? 20 : 5); gc(); } return make(name); });
        await m.evaluate();
        console.log(sum);
      })();`;
    assert.strictEqual(require('child_process').execFileSync(process.execPath, ['--expose-gc', '--no-warnings', '--experimental-vm-modules', '-e', program], { encoding: 'utf8' }), 'abc\n');
  },
  /** lodash's isNative and core-js look for it. */
  'the text of functions that are built in'() {
    const { get } = Object.getOwnPropertyDescriptor(Intl.NumberFormat.prototype, 'format');
    for (const [f, name] of [[Intl.Collator, 'Collator'], [Intl.Locale.prototype.toString, 'toString'], [get, 'get format'], [new Intl.NumberFormat().format, ''], [''.localeCompare, 'localeCompare'],
      [WebAssembly.compile, 'compile'], [WebAssembly.Memory, 'Memory'], [DisposableStack, 'DisposableStack'], [DisposableStack.prototype.use, 'use']]) assert.strictEqual(`${f}`, `function ${name}() { [native code] }`);
    assert.strictEqual(require('util').inspect(Intl.Collator), '[Function: Collator]');
  },
};
(async () => { for (const [name, check] of Object.entries(checks)) { try { await check(); } catch (e) { process.exitCode = 1; console.log(`${name}: ${e.stack}`); } } })();
