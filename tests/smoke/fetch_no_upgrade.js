// A 101 that does not say to what it changes is no answer, and none will follow: whoever waits for one hears of it at once.
const net = require('node:net');
const heads = { bare: '', length: 'Content-Length: 2\r\n', other: 'Upgrade: websocket\r\nConnection: xupgrade\r\n', good: 'Upgrade: x\r\nConnection: upgrade\r\n' };
const server = net.createServer((c) => { c.on('error', () => {}).once('data', (d) => c.write(`HTTP/1.1 101 Changes\r\n${heads[/ \/(\w+)/.exec(d)[1]]}\r\n`)); }).listen(0, '127.0.0.1', async () => {
  const { port } = server.address(), late = () => new Promise((done) => setTimeout(done, 5000, 'waits for ever'));
  for (const what of Object.keys(heads)) {
    console.log('fetch', what, await Promise.race([fetch(`http://127.0.0.1:${port}/${what}`).then((r) => r.status, (e) => e.name), late()]));
    const socket = new WebSocket(`ws://127.0.0.1:${port}/${what}`);
    console.log('WebSocket', what, await Promise.race([new Promise((done) => { socket.onopen = () => done('open'); socket.onclose = (e) => done(`closed ${e.code}`); }), late()]));
  }
  process.exit();
});
