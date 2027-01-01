// A program changes how lists, maps and sets are gone through: `next`, `return` and Symbol.iterator. The library goes through its own lists as before, and the program is
// neither asked nor broken by what it does there; where the program itself goes through them, or a built-in function does for it, its functions are called.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const calls = new Map();
const count = (name) => { if (counting) calls.set(name, (calls.get(name) ?? 0) + 1); };
let counting = false;
const protos = [
  ['array', Object.getPrototypeOf([][Symbol.iterator]()), Array.prototype],
  ['map', Object.getPrototypeOf(new Map()[Symbol.iterator]()), Map.prototype],
  ['set', Object.getPrototypeOf(new Set()[Symbol.iterator]()), Set.prototype],
];
const change = {
  return: () => protos.map(({ 0: name, 1: p }) => {
    Object.defineProperty(p, 'return', { configurable: true, writable: true, value() { count(`${name} return`); return {}; } });
    return () => { delete p.return; };
  }),
  'return that throws': () => protos.map(({ 0: name, 1: p }) => {
    Object.defineProperty(p, 'return', { configurable: true, get() { count(`${name} return`); throw new Error(`${name} return`); } });
    return () => { delete p.return; };
  }),
  next: () => protos.map(({ 0: name, 1: p }) => {
    const next = p.next;
    p.next = function() { count(`${name} next`); return Reflect.apply(next, this, []); };
    return () => { p.next = next; };
  }),
  iterator: () => protos.map(({ 0: name, 2: p }) => {
    const iterator = p[Symbol.iterator];
    p[Symbol.iterator] = function() { count(`${name} iterator`); return Reflect.apply(iterator, this, []); };
    return () => { p[Symbol.iterator] = iterator; };
  }),
};

const http = require('http'), vm = require('vm'), util = require('util'), { Worker } = require('worker_threads'), { execFile, spawnSync } = require('child_process');
const { Readable, Writable, Transform, promises: streams } = require('stream'), zlib = require('zlib'), { EventEmitter, once } = require('events');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'library-lists-'));

const map = new Map([[1, { c: 2 }]]), set = new Set([1]);

// (written without patterns and spreads of lists, which would call the changed functions themselves)
const work = {
  files: async () => {
    const f = path.join(folder, 'a');
    await new Promise((done) => fs.createWriteStream(f).end('hello', done));
    let n = 0;
    for await (const piece of fs.createReadStream(f)) n += piece.length;
    await fs.promises.appendFile(f, ' you');
    fs.cpSync(f, `${f}2`);
    const names = fs.readdirSync(folder, { withFileTypes: true }).map((e) => e.name).sort().join();
    let code;
    try { fs.readFileSync(path.join(folder, 'none')); } catch (e) { code = `${e.code} ${e.message.slice(0, 33)}`; }
    fs.rmSync(`${f}2`);
    return [n, names, code, await fs.promises.readFile(f, 'utf8')].join();
  },
  // (the iterator of what `Readable.from` is given belongs to the program, and is asked for `return`: a list comes below)
  streams: async () => {
    const got = [];
    await streams.pipeline(Readable.from(function*() { yield 'a'; yield 'b'; yield 'c'; }()), new Transform({ transform(piece, _, done) { done(null, `${piece}!`); } }),
                           new Writable({ write(piece, _, done) { got.push(String(piece)); done(); } }));
    (await Readable.from(function*() { yield 1; yield 2; yield 3; yield 4; }()).map((x) => x * 2).filter((x) => x > 2).toArray()).forEach((x) => got.push(x));
    const e = new EventEmitter();
    setImmediate(() => e.emit('x', 1, 2));
    (await once(e, 'x')).forEach((x) => got.push(x));
    return got.join();
  },
  http: async () => {
    const server = http.createServer((request, answer) => { answer.setHeader('X-A', ['1', '2']); request.resume().on('end', () => answer.end(request.url)); });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address();
    const agent = new http.Agent({ keepAlive: true });
    const got = [];
    for (let i = 0; i < 3; i++) {
      got.push(await new Promise((done, fail) => {
        http.get({ port, host: '127.0.0.1', path: `/${i}?a=b`, agent, headers: { a: 'b' } }, (answer) => {
          let text = `${answer.statusCode} ${answer.headers['x-a']} `;
          answer.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => done(text));
        }).on('error', fail);
      }));
    }
    agent.destroy();
    const answer = await fetch(`http://127.0.0.1:${port}/f`, { method: 'POST', body: 'x', headers: { a: 'b' } });
    got.push(answer.status, await answer.text(), answer.headers.get('x-a'));
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    return got.join();
  },
  contexts: async () => {
    let n = 0;
    // (often enough for machine code)
    for (let i = 0; i < 40; i++) n += vm.runInContext('a + [1, 2].length', vm.createContext({ a: i }));
    let text;
    try { vm.runInNewContext('a b', {}, 'x.js'); } catch (e) { text = e.name; }
    return `${n} ${text}`;
  },
  workers: () => new Promise((done, fail) => {
    const worker = new Worker('const { parentPort, workerData } = require("worker_threads"); parentPort.postMessage([workerData, process.env.A])', { eval: true, workerData: [1, 2], env: { A: 'b' } });
    let got;
    worker.on('message', (m) => { got = m; }).on('error', fail).on('exit', (code) => done(`${JSON.stringify(got)} ${code}`));
  }),
  processes: async () => {
    const { stdout } = await util.promisify(execFile)(process.execPath, ['-p', 'process.argv.length + process.env.A', 'x'], { env: { ...process.env, A: '1' } });
    return `${stdout.trim()} ${spawnSync(process.execPath, ['-e', 'process.exit(3)']).status}`;
  },
  texts: async () => [
    util.inspect({ a: [1, [2]], b: map, c: set }), util.format('%s %d %j', 'a', 1, { a: 1 }),
    new URL('http://a.b/c?d=e&f=g').searchParams.get('f'), new URLSearchParams({ a: 1, b: 2 }).toString(),
    zlib.gunzipSync(await util.promisify(zlib.gzip)('packed')).toString(), new Intl.NumberFormat('de').format(1234.5), new Intl.DateTimeFormat('en', { timeZone: 'UTC', dateStyle: 'full' }).format(0),
  ].join(),
};

/** What the program does by itself: its functions have to be called as often as in Node. */
const own = () => {
  const list = [1, 2, 3];
  const [a, b] = list;
  const { length } = [...list];
  for (const x of list) if (x === 2) break;
  for (const [k] of new Map([[1, 2], [3, 4]])) if (k === 1) break;
  for (const x of new Set(list)) if (x === 1) break;
  let text = '';
  try { new Map([[1, 2], 3]); } catch (e) { text = e.message; }
  try { Array.from(list, (x) => { if (x === 2) throw new Error('in the middle'); }); } catch (e) { text += e.message; }
  return [a, b, length, Math.max(...list), text].join();
};

const ours = 'bode' in process.versions;
(async () => {
  const plain = {};
  for (const name in work) console.log(name, plain[name] = await work[name]());
  for (const kind in change) {
    // (Node's own library calls them in places, and fails where one throws)
    const back = change[kind]();
    counting = ours;
    for (const name in work) {
      if (!ours && kind === 'return that throws') continue;
      let got;
      try { got = await work[name](); } catch (e) { got = e.stack; }
      if (got !== plain[name]) console.log(kind, name, got);
    }
    counting = false;
    if (calls.size > 0) console.log('called by the library:', JSON.stringify(Array.from(calls.keys())));
    calls.clear();
    console.log(kind, 'Readable.from', await Readable.from([1, 2, 3]).toArray().then(String, (e) => e.message));
    counting = true;
    let got;
    for (let i = 0; i < 300; i++) { try { got = own(); } catch (e) { got = e.message; } }
    counting = false;
    back.forEach((f) => f());
    console.log(kind, got, [...calls].sort().join(' '));
    calls.clear();
  }
  fs.rmSync(folder, { recursive: true });
})();
