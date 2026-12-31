// Connections and finished work of the thread pool are told of in the order in which they became ready, not in the one in which they were opened.
'use strict';
const net = require('node:net'), fs = require('node:fs'), { once } = require('node:events');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** Holds up everything, so that what happens meanwhile is there at once afterwards. */
const hold = (ms) => { const end = performance.now() + ms; while (performance.now() < end); };

(async () => {
  let seen = [];
  const server = net.createServer((c) => c.on('data', (d) => seen.push(String(d))).on('end', () => seen.push('end')));
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const clients = [];
  for (let i = 0; i < 5; i++) { clients.push(net.connect(server.address().port, '127.0.0.1')); await once(clients[i], 'connect'); }
  const round = async (name, order) => {
    seen = [];
    await wait(20);
    order();
    await wait(100);
    console.log(name, seen.join(' '));
  };
  const read = () => fs.stat(__filename, () => seen.push('file'));
  await round('as opened:', () => { for (const i of [0, 1, 2, 3, 4]) clients[i].write(`c${i}`); });
  await round('backwards:', () => { for (const i of [4, 3, 2, 1, 0]) clients[i].write(`c${i}`); });
  await round('mixed:', () => { for (const i of [2, 4, 0, 3, 1]) clients[i].write(`c${i}`); });
  for (let i = 0; i < 2; i++) {
    await round('a file, then a connection:', () => { read(); hold(50); clients[1].write('c1'); });
    await round('a connection, then a file:', () => { clients[1].write('c1'); read(); hold(50); });
    await round('between two:', () => { clients[3].write('c3'); read(); hold(50); clients[0].write('c0'); });
  }
  await round('ends:', () => { for (const i of [3, 0, 4]) clients[i].destroy(); });
  for (const c of clients) c.destroy();
  server.close();
})();
