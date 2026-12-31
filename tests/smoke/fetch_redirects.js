'use strict';
// What fetch() takes along when a server sends it elsewhere: to another origin, from https to http and back. Authorization, cookies and Proxy-Authorization stay behind,
// for good; the method, the body and the referrer follow the rules of the standard. The certificate is made for these tests. Node prints the same.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const read = (name) => fs.readFileSync(path.join(__dirname, 'certs', name)), cert = read('rsa.pem');
void Headers;
const Agent = globalThis[Symbol.for('undici.globalDispatcher.2')].constructor;
const dispatcher = new Agent({ connect: { ca: [cert], servername: 'a.test' } });
const names = new Map(), bases = {};
/** The names of the servers in place of their ports, which are others each time. */
const named = (text) => String(text).replace(/https?:\/\/127\.0\.0\.1:\d+/g, (o) => names.get(o) ?? o).replace(/127\.0\.0\.1:\d+/g, (h) => names.get(h) ?? h);
let seen = [], plan;

function answer(name) {
  return (q, r) => {
    const chunks = [];
    q.on('data', (d) => chunks.push(d)).on('end', () => {
      const kept = ['host', 'authorization', 'cookie', 'proxy-authorization', 'x-own', 'content-type', 'content-length', 'transfer-encoding', 'referer', 'origin', 'sec-fetch-mode'];
      seen.push(`  ${name} ${q.method} ${q.url} ${kept.filter((k) => q.headers[k] !== undefined).map((k) => `${k}=${named(q.headers[k])}`).join(' ')}${chunks.length ? ` body=${Buffer.concat(chunks)}` : ''}`);
      const step = plan[Number(q.url.slice(1).split('?')[0])];
      if (!step) { r.end(`the end at ${name}`); return; }
      const [status, to, headers] = step;
      r.writeHead(status, { location: to.replace(/^\w+(?=\/)/, (n) => bases[n] ?? n).replace(/@(\w+)/, (_, n) => bases[n].replace('://', '://me:secret@')), 'set-cookie': 'kept=no', ...headers });
      r.end('elsewhere');
    });
  };
}
async function go(title, steps, init = {}) { // (the address of an opaque answer is empty by the standard, and in Node the real one)
  plan = steps; seen = [];
  const headers = { 'authorization': 'Bearer secret', 'cookie': 'id=secret', 'proxy-authorization': 'Basic secret', 'x-own': 'mine' };
  let end;
  try {
    const r = await fetch(`${bases[init.from ?? 'safe']}/0`, { dispatcher, headers, ...init });
    end = `${r.status} ${r.type} redirected ${r.redirected} ${r.type === 'opaque' ? '' : named(r.url)} ${JSON.stringify(await r.text())} ${r.headers.get('set-cookie')}`;
  } catch (e) { end = `${e.name}: ${e.message} (${named(e.cause?.message)})`; }
  if (seen.length > 3) seen.splice(1, Infinity, `  and ${seen.length - 1} more`);
  console.log(`${title}\n${seen.join('\n')}\n  => ${end}`);
}

(async () => {
  const servers = { safe: https.createServer({ cert, key: read('rsa.key') }, answer('safe')), other: https.createServer({ cert, key: read('rsa.key') }, answer('other')), open: http.createServer(answer('open')) };
  for (const name in servers) {
    await new Promise((done) => servers[name].listen(0, '127.0.0.1', done));
    const host = `127.0.0.1:${servers[name].address().port}`;
    bases[name] = `http${name === 'open' ? '' : 's'}://${host}`;
    names.set(bases[name], name).set(host, name);
  }
  await go('same origin', [[302, '/1']]);
  await go('https to another https', [[302, 'other/1']]);
  await go('https to http', [[302, 'open/1']]);
  await go('http to https', [[302, 'safe/1']], { from: 'open' });
  await go('away and back again', [[307, 'open/1'], [307, 'safe/2']]);
  for (const status of [301, 302, 303, 307, 308]) {
    for (const method of ['POST', 'PUT', 'HEAD']) await go(`${method} ${status} from https to http`, [[status, 'open/1']], { method, body: method === 'HEAD' ? undefined : 'the text' });
  }
  const stream = () => new Blob(['streamed']).stream();
  for (const status of [302, 303, 307]) await go(`a stream, ${status}`, [[status, 'open/1']], { method: 'POST', body: stream(), duplex: 'half' });
  await go('name and password in the place', [[302, '@other/1']]);
  await go('the same with no-cors', [[302, '@other/1']], { mode: 'no-cors' });
  await go('same-origin only', [[302, 'other/1']], { mode: 'same-origin' });
  await go('not to follow', [[302, 'open/1']], { redirect: 'manual' });
  await go('an error', [[302, 'open/1']], { redirect: 'error' });
  for (const place of ['data:text/plain,no', 'file:///etc/passwd', 'javascript:1', 'http://', '//', '', '?again', '#hash', '\\\\127.0.0.1:1\\x']) await go(`to ${JSON.stringify(place)}`, [[302, place]]);
  for (const referrerPolicy of ['', 'no-referrer', 'origin', 'same-origin', 'strict-origin', 'no-referrer-when-downgrade', 'origin-when-cross-origin', 'strict-origin-when-cross-origin', 'unsafe-url']) {
    await go(`referrer, ${referrerPolicy || 'as it is'}`, [[302, 'open/1'], [302, 'other/2']], { from: 'other', referrer: `${bases.safe}/from?secret`, referrerPolicy });
  }
  await go('the policy of an answer', [[302, 'other/1', { 'referrer-policy': 'nonsense, unsafe-url' }], [302, 'open/2', { 'referrer-policy': 'no-referrer' }]], { referrer: `${bases.safe}/from?secret` });
  for (const name in servers) { servers[name].closeAllConnections(); servers[name].close(); }
  await dispatcher.close();
})();
