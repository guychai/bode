// Several requests in one packet: the order of events when one has trailers, and what a new protocol gets of a request whose body is damaged or not whole.
const http = require('http'), net = require('net');
const { HTTPParser } = require('_http_common');

function pieces(text) {
  const p = new HTTPParser(), log = [];
  p.initialize(HTTPParser.REQUEST, {});
  p[HTTPParser.kOnHeaders] = (h, url) => { log.push(`some ${url} ${h}`); };
  p[HTTPParser.kOnHeadersComplete] = (major, minor, h, method, url) => { log.push(`head ${url} ${h}`); return 0; };
  p[HTTPParser.kOnBody] = (b) => { log.push(`body ${b}`); };
  p[HTTPParser.kOnMessageComplete] = () => { log.push('done'); };
  p.execute(Buffer.from(text));
  p.close();
  return log.join(' | ');
}
const TRAILERS = 'POST /one HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\nT: 1\r\n\r\n', NEXT = 'GET /two HTTP/1.1\r\nHost: b\r\n\r\n', LAST = 'GET /three HTTP/1.1\r\nHost: c\r\nConnection: close\r\n\r\n';
console.log(pieces(TRAILERS + NEXT + LAST));
console.log(pieces(NEXT + TRAILERS + NEXT + TRAILERS));
console.log(pieces(NEXT + LAST));

async function said(text) {
  const log = [];
  const server = http.createServer((req, res) => {
    log.push(`${req.url} ${JSON.stringify(req.headers)}`);
    req.on('data', (d) => log.push(`${req.url} data ${d}`)).on('end', () => { log.push(`${req.url} end ${JSON.stringify(req.trailers)}`); res.end(req.url); });
  });
  server.on('clientError', (e, socket) => { log.push(e.code); socket.destroy(); });
  server.on('upgrade', (req, socket, head) => { log.push(`upgrade ${req.url} ${JSON.stringify(String(head))} ${req.complete}`); socket.on('error', () => {}); setImmediate(() => socket.destroy()); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  let got = '';
  await new Promise((done) => net.connect(server.address().port, '127.0.0.1', function() { this.write(text); }).on('data', (d) => { got += d; }).on('error', () => {}).on('close', done));
  await new Promise((done) => server.close(done));
  console.log(log.join(' | '), (got.match(/\r\n\r\n\/[a-z]+/g) || []).map((x) => x.trim()).join());
}
const upgrade = (rest) => 'POST /up HTTP/1.1\r\nHost: a\r\nConnection: upgrade\r\nUpgrade: x\r\n' + rest;
(async () => {
  await said(TRAILERS + NEXT + LAST);
  await said(TRAILERS + TRAILERS + LAST);
  await said(NEXT + TRAILERS.replace('T: 1\r\n', '') + LAST);
  await said(upgrade('\r\nafter'));
  await said(upgrade('Content-Length: 5\r\n\r\nhelloafter'));
  await said(upgrade('Content-Length: 9\r\n\r\nhello'));
  await said(upgrade('Transfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\nafter'));
  await said(upgrade('Transfer-Encoding: chunked\r\n\r\n5\r\nhelloX\r\n0\r\n\r\nafter'));
  await said(upgrade('Transfer-Encoding: chunked\r\n\r\nX\r\nGET /smuggled HTTP/1.1\r\n\r\n'));
  await said(upgrade('Transfer-Encoding: chunked\r\n\r\n5\r\nhel'));
})();
