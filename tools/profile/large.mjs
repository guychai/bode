// Programs that do more than those of tests/packages, for tools/profile.sh: a tool of npm works on the sources of packages.
//
//   large.mjs eslint|prettier|babel|tsc|serve      (in third_party/packages)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const HERE = path.resolve('node_modules'), require = createRequire(path.join(HERE, 'x.js'));
const text = (f) => fs.readFileSync(path.join(HERE, f), 'utf8'), SOURCES = ['moment/moment.js', 'lodash/lodash.js', 'immutable/dist/immutable.js'];

const what = {
  async eslint() {
    const { ESLint } = require('eslint'), names = `no-unused-vars no-undef no-redeclare no-empty no-cond-assign no-control-regex no-dupe-args no-dupe-keys no-duplicate-case no-fallthrough
      no-func-assign no-irregular-whitespace no-loss-of-precision no-misleading-character-class no-prototype-builtins no-regex-spaces no-self-assign no-sparse-arrays no-unreachable
      no-unsafe-finally no-useless-escape no-useless-backreference use-isnan valid-typeof eqeqeq prefer-const no-var no-shadow no-use-before-define consistent-return`;
    const rules = Object.fromEntries(names.split(/\s+/).map((n) => [n, 'warn'])), eslint = new ESLint({ overrideConfigFile: true, overrideConfig: [{ rules }] });
    for (const f of SOURCES) console.log(f, (await eslint.lintText(text(f), { filePath: 'x.js' }))[0].messages.length);
  },
  async prettier() {
    const { format } = await import(pathToFileURL(path.join(HERE, 'prettier/index.mjs')));
    for (const f of SOURCES) console.log(f, (await format(text(f), { parser: 'babel' })).length);
  },
  babel() {
    const { transformSync } = require('@babel/core'), presets = [require.resolve('@babel/preset-env')];
    for (const f of SOURCES) console.log(f, transformSync(text(f), { configFile: false, babelrc: false, compact: false, presets }).code.length);
  },
  tsc() {
    const ts = require('typescript');
    const program = ts.createProgram([path.join(HERE, 'rxjs/src/index.ts')], { noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ES2020, lib: ['lib.es2020.d.ts', 'lib.dom.d.ts'],
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: ['node'] });
    console.log(program.getSourceFiles().length, ts.getPreEmitDiagnostics(program).length);
  },
  /** Servers that are also their own clients: plain, with a body to parse, files, and two frameworks. */
  async serve() {
    const agent = new http.Agent({ keepAlive: true, maxSockets: 16 });
    const ask = (port, url, body) => new Promise((resolve, reject) => {
      const q = http.request({ port, path: url, agent, method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json', 'content-length': body.length } : {} }, (r) => {
        let n = 0;
        r.on('data', (d) => { n += d.length; }).on('end', () => resolve(n)).on('error', reject);
      });
      q.on('error', reject).end(body);
    });
    const load = async (name, port, url, body) => {
      let left = 4000, bytes = 0;
      await Promise.all(Array.from({ length: 16 }, async () => { while (left-- > 0) { const n = await ask(port, url(left), body); bytes += n; } }));
      console.log(name, bytes);
    };
    const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    const file = path.join(HERE, 'moment/moment.js'), order = JSON.stringify({ id: 7, customer: 'A. Person', items: Array.from({ length: 20 }, (_, i) => ({ sku: `s-${i}`, price: i * 1.25, ok: i % 2 === 0 })) });
    const plain = http.createServer((q, r) => {
      if (q.url === '/file') { fs.createReadStream(file).pipe(r); return; }
      if (q.method !== 'POST') { r.end('hello world'); return; }
      let t = '';
      q.setEncoding('utf8').on('data', (d) => { t += d; }).on('end', () => { const o = JSON.parse(t); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ n: o.items.length, o })); });
    });
    let port = await listen(plain);
    await load('plain', port, () => '/');
    await load('json', port, () => '/', order);
    await load('file', port, () => '/file');
    plain.close();
    const express = require('express'), app = express();
    app.use(express.json());
    app.get('/user/:id', (q, r) => r.json({ id: q.params.id, page: q.query.page }));
    app.post('/order', (q, r) => r.status(201).json({ n: q.body.items.length }));
    const shop = http.createServer(app);
    port = await listen(shop);
    await load('express', port, (i) => `/user/${i}?page=${i % 9}`);
    await load('express, body', port, () => '/order', order);
    shop.close();
    const fast = require('fastify')();
    fast.get('/user/:id', async (q) => ({ id: q.params.id, page: q.query.page }));
    await fast.listen({ port: 0, host: '127.0.0.1' });
    await load('fastify', fast.server.address().port, (i) => `/user/${i}?page=${i % 9}`);
    agent.destroy();
    await fast.close();
  },
};
await what[process.argv[2]]();
