// A request that waits for a connection goes out in the async context it was made in, not in that of the one before it. (To a server with TLS the first one
// shows whether it speaks HTTP/2, and the others wait for that.)
import { AsyncLocalStorage } from 'node:async_hooks';
import net from 'node:net';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
const store = new AsyncLocalStorage(), seen = [];
const write = net.Socket.prototype.write;
net.Socket.prototype.write = function (chunk, ...rest) { const m = /^GET \/(\w+)/.exec(chunk); if (m !== null) seen.push([m[1], store.getStore()]); return write.call(this, chunk, ...rest); };
const read = (name) => readFileSync(new URL(`certs/${name}`, import.meta.url));
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const server = createServer({ key: read('rsa.key'), cert: read('rsa.pem') }, (req, res) => setTimeout(() => res.end(req.url), 2));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const at = `https://127.0.0.1:${server.address().port}`;
const get = (name) => store.run(`of ${name}`, async () => { const text = await (await fetch(`${at}/${name}`)).text(); return `${text} ${store.getStore()}`; });
console.log(await Promise.all(['a', 'b', 'c', 'd'].map(get)));
console.log(await get('e'), await get('f'));
net.Socket.prototype.write = write;
console.log(seen.sort().map((s) => s.join(' ')).join(', '));
server.closeAllConnections(); server.close();
