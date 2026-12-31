// Events of the agent that fetch() sends through: with the pool and the connection they are about, whose socket programs look for to refuse some addresses.
import { createServer } from 'node:http';
import { once } from 'node:events';
void Response;
const Agent = (globalThis[Symbol.for('undici.globalDispatcher.2')] ?? globalThis[Symbol.for('undici.globalDispatcher.1')]).constructor;
const serve = async (f) => { const s = createServer(f).listen(0, '127.0.0.1'); await once(s, 'listening'); return [s, s.address().port]; };
const socketOf = (client) => client[Object.getOwnPropertySymbols(client).find((s) => s.description === 'socket')];
const [server, port] = await serve((q, r) => { if (q.url === '/cut') q.socket.destroy(); else r.end('ok'); });
const get = async (url, options) => { try { const r = await fetch(url, options); console.log(r.status, await r.text()); } catch (e) { console.log(e.name, e.message, e.cause?.name, e.cause?.message, e.cause?.code); } };
{
  const agent = new Agent();
  for (const e of ['connect', 'disconnect', 'connectionError', 'drain']) agent.on(e, (origin, targets, err) => console.log(e, `${origin}`.replace(port, 'PORT'), targets.map((x) => x.constructor.name).join(), targets[0] === agent, socketOf(targets.at(-1))?.remoteAddress, err?.code));
  await get(`http://127.0.0.1:${port}/`, { dispatcher: agent });
  await get(`http://127.0.0.1:${port}/cut`, { dispatcher: agent });
  await agent.close();
}
{ // refused by a listener: nothing is sent
  const [other, at] = await serve((q, r) => { asked++; r.end('secret'); }), agent = new Agent();
  let asked = 0, connected = 0;
  agent.on('connect', (origin, targets) => { connected++; const s = socketOf(targets.at(-1)); if (s.remoteAddress === '127.0.0.1') s.destroy(new Error('not this address')); });
  await get(`http://127.0.0.1:${at}/`, { dispatcher: agent });
  await get(`http://127.0.0.1:${at}/`, { dispatcher: agent, method: 'POST', body: 'x' });
  console.log('connected', connected, 'asked', asked);
  agent.destroy(); other.close();
}
for (const connections of [1, 2]) { // more requests than connections: one `drain` when the last of them is on its way
  const [other, at] = await serve((q, r) => setTimeout(() => r.end('x'), 20)), agent = new Agent({ connections });
  let told = '';
  agent.on('drain', (origin, targets) => { told += ` ${targets[0].constructor.name} ${targets.at(-1).constructor.name}`; });
  await Promise.all(Array.from({ length: 5 }, async () => (await fetch(`http://127.0.0.1:${at}/`, { dispatcher: agent })).text()));
  await new Promise((resolve) => setTimeout(resolve, 30));
  console.log(connections, told);
  agent.destroy(); other.close();
}
server.close();
