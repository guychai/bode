// The id of the last event goes back to the server when an EventSource connects again; one that no header can hold is left out, and does not keep it from connecting.
const net = require('node:net');
if (typeof EventSource === 'undefined') { require('node:child_process').spawnSync(process.execPath, ['--experimental-eventsource', '--no-warnings', __filename], { stdio: 'inherit' }); process.exit(); }
(async () => {
  for (const id of ['one', ' one ', '\t', 'a\u0001b', '\u007f', '\v\f', 'é€', 'a\0b', ':', 'x'.repeat(5000)]) {
    const seen = [];
    const server = net.createServer((c) => {
      let text = '';
      c.on('error', () => {}).on('data', (d) => {
        text += d.toString('latin1');
        if (!text.includes('\r\n\r\n')) return;
        const sent = /\r\nlast-event-id: (.*?)\r\n/i.exec(text)?.[1];
        seen.push(sent === undefined ? 'no id' : sent.length > 100 ? sent.length : JSON.stringify(sent));
        c.end(seen.length === 1 ? Buffer.from(`HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\nid: ${id}\ndata: 1\n\n`) : 'HTTP/1.1 204 No\r\nconnection: close\r\n\r\n');
      });
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const source = new EventSource(`http://127.0.0.1:${server.address().port}/`, { node: { reconnectionTime: 1 } });
    await Promise.race([new Promise((done) => { source.onerror = () => { if (source.readyState === EventSource.CLOSED) done(); }; }), new Promise((done) => setTimeout(done, 3000))]);
    source.close();
    server.close();
    console.log(id.length > 100 ? id.length : JSON.stringify(id), '|', seen.join(', then '));
  }
  process.exit();
})();
