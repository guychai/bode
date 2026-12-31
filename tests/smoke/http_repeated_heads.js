'use strict';
// The same headers with each request of a connection, and headers that are nearly the same: what the last messages had is kept, and must be told from what comes now
const http = require('http'), net = require('net');
const seen = [];
const server = http.createServer((req, res) => {
  const body = []; const first = { raw: req.rawHeaders.join('|'), headers: JSON.stringify(req.headers), distinct: JSON.stringify(req.headersDistinct) };
  // whoever changes these must not change those of the next message
  req.rawHeaders[1] = 'changed'; req.rawHeaders.push('more'); req.headers.host = 'changed'; if (req.url === '/empty') req.rawHeaders.length = 0;
  req.on('data', (d) => body.push(d)).on('end', () => { seen.push([req.method, req.url, req.httpVersion, first.raw, first.headers, first.distinct, Buffer.concat(body).toString(), req.complete].join(' ')); res.sendDate = false; res.setHeader('X-Url', req.url); res.end('ok'); });
});
server.on('clientError', (e, socket) => { seen.push(e.code); socket.end('HTTP/1.1 400 no\r\n\r\n'); });
const send = (parts, at = 0) => new Promise((resolve) => {
  let all = ''; const socket = net.connect(server.address().port, '127.0.0.1').setEncoding('latin1');
  socket.on('data', (d) => { all += d; }).on('close', () => resolve(all)).on('error', () => {});
  (async () => { for (const p of parts) { socket.write(p, 'latin1'); if (at) await new Promise((r) => setTimeout(r, at)); } socket.end(); })();
});
const A = 'Host: a\r\nX-One: 1\r\nAccept: */*\r\n', all = (h, url = '/', method = 'GET', version = '1.1', body = '') => `${method} ${url} HTTP/${version}\r\n${h}\r\n${body}`;
const report = async (name, parts, at) => {
  const answer = await send(parts, at); const n = seen.length, uniq = []; for (const s of seen) if (s !== uniq.at(-1)?.[0]) uniq.push([s, 1]); else uniq.at(-1)[1]++;
  console.log(name, n, (answer.match(/HTTP\/1\.1 \d+/g) ?? []).join().replace(/(HTTP\/1\.1 200,?)+/, (m) => `200 x ${m.match(/200/g).length} `)); for (const [s, k] of uniq) console.log('  ', k, s); seen.length = 0;
};
server.listen(0, '127.0.0.1', async () => {
  await report('same', Array(20).fill(all(A)));
  await report('same in one piece', [all(A).repeat(20)]);
  await report('one letter', [all(A), all(A), all(A.replace('X-One: 1', 'X-One: 2')), all(A), all(A.replace('X-One', 'x-one')), all(A.replace('*/*', '*/+'))]);
  await report('longer and shorter', [all(A), all(A + 'X-Two: 2\r\n'), all(A), all('Host: a\r\n'), all(A + 'X-Two: 2\r\n'), all('X: 1\r\nHost: a\r\nX-One: 1\r\nAccept: */*\r\n')]);
  await report('urls', ['/', '/a', '/b?c=d', '/empty', '/', '/empty', '/'].map((u) => all(A, u)));
  const L = 'Host: a\r\nContent-Length: 5\r\n', C = 'Host: a\r\nTransfer-Encoding: chunked\r\n';
  await report('bodies', [all(L, '/', 'POST', '1.1', 'hello'), all(L, '/', 'POST', '1.1', 'world'), all(L, '/', 'PUT', '1.1', 'GET /'), all(L, '/', 'POST', '1.1', '\r\n\r\n.'), all(A)]);
  await report('chunks', [all(C, '/', 'POST', '1.1', '3\r\nabc\r\n0\r\n\r\n'), all(C, '/', 'POST', '1.1', '3\r\ndef\r\n0\r\n\r\n'), all(A)]);
  await report('in pieces', [all(A), all(A).slice(0, 30), all(A).slice(30), all(A).slice(0, -2), '\r\n', all(A), all(L, '/', 'POST', '1.1', 'he'), 'llo', all(L, '/', 'POST', '1.1', 'world')], 20);
  await report('old version', [all(A + 'Connection: keep-alive\r\n', '/', 'GET', '1.0'), all(A + 'Connection: keep-alive\r\n'), all(A, '/', 'GET', '1.0'), all(A)]);
  await report('closes', [all(A), all(A + 'Connection: close\r\n'), all(A)]);
  await report('a head as body', [all(`Host: a\r\nContent-Length: ${A.length + 2}\r\n`, '/', 'POST', '1.1', A + '\r\n'), all(A)]);
  await report('no host', [all('X-One: 1\r\n'), all('X-One: 1\r\n')]);
  await report('expects', [all(A + 'Expect: 100-continue\r\n'), all(A + 'Expect: 100-continue\r\n')]);
  await report('many kinds', Array.from({ length: 60 }, (_, i) => all(`Host: a\r\nX-Number: ${i % 11}\r\n`)));
  await report('always others', [...Array.from({ length: 50 }, (_, i) => all(`Host: a\r\nX-Number: ${i}\r\n`)), all(A), all(A), all(A)]);
  await report('faulty', [all(A), all(A.replace('X-One: 1', 'X One: 1'))]);
  await report('faulty value', [all(A), all(A.replace('X-One: 1', 'X-One: \x01'))]);
  server.maxHeadersCount = 2; await report('few allowed', [all(A), all(A), all('Host: a\r\n'), all(A)]);
  server.maxHeadersCount = 0; await report('all allowed', [all(A), all(A)]);
  server.close();
  // too long together with the URL, with a limit of its own
  const small = http.createServer({ maxHeaderSize: 200 }, (req, res) => { req.resume(); res.sendDate = false; res.end(`${req.url.length}`); });
  small.listen(0, '127.0.0.1', async () => {
    const pad = `Host: a\r\nX-Pad: ${'p'.repeat(120)}\r\n`; const socket = net.connect(small.address().port, '127.0.0.1').setEncoding('latin1'); let got = '';
    socket.on('data', (d) => { got += d; }).on('close', () => { console.log(got.match(/HTTP\/1\.1 \d+/g).join()); small.close(); });
    for (const n of [1, 1, 20, 100, 1]) { socket.write(all(pad, '/'.padEnd(n, 'u'))); await new Promise((r) => setTimeout(r, 15)); }
    socket.end();
  });
});
// answers with the same head
const back = net.createServer((s) => { let n = 0; s.on('data', () => { n++; s.write(n % 4 === 3 ? 'HTTP/1.1 200 OK\r\nX-A: 1\r\nContent-Length: 3\r\n\r\nabc' : 'HTTP/1.1 200 OK\r\nX-A: 1\r\nContent-Length: 2\r\n\r\nhi'); }).on('error', () => {}); });
process.on('exit', () => { console.log(answers.join()); });
const answers = [];
back.listen(0, '127.0.0.1', () => {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 }); let left = 12;
  const next = () => http.get({ port: back.address().port, host: '127.0.0.1', agent }, (res) => { let b = ''; const raw = res.rawHeaders.join('='); res.rawHeaders.length = 1; res.setEncoding('utf8').on('data', (d) => { b += d; }).on('end', () => { answers.push(raw + b); if (--left > 0) next(); else { agent.destroy(); back.close(); } }); });
  next();
});
