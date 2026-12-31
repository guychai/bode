// After how many microtasks a body has been read. Who reads one clone in a listener, and another in the program, relies on the order (the package msw does).
async function count(name, read) {
  for (let i = 0; i < 3; i++) await read();
  let done = false, micro = 0;
  read().finally(() => { done = true; });
  while (!done && micro < 50) { await null; micro++; }
  console.log(name, done ? micro < 50 : 'takes turns of the event loop');
  return micro;
}
const form = () => { const f = new FormData(); f.set('a', '1'); f.append('b', 'zwei\nü'); return f; };
const n = {};
n.text = await count('text', () => new Response('abc').text());
n.clone = await count('text of a clone', () => new Response('abc').clone().text());
n.json = await count('json', () => Response.json({ a: 1 }).json());
n.bytes = await count('bytes', () => new Response(new Uint8Array(5)).bytes());
n.blob = await count('blob', () => new Response('abc').blob());
n.request = await count('text of a request', () => new Request('http://a/', { method: 'POST', body: 'abc' }).text());
n.stream = await count('text of a stream', () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(3)); c.close(); } })).text());
n.none = await count('no body', () => new Response(null).text());
console.log(n);
await count('text of a form', () => new Response(form()).text());
await count('form', () => new Response(form()).formData());

// forms are what they were, sent twice too
console.log([...await new Response(form()).formData()]);
const file = form();
file.set('f', new File(['x'.repeat(70000)], 'n.txt', { type: 'text/x' }));
const back = await new Response(file).formData();
console.log([...back.keys()], back.get('b'), back.get('f').name, back.get('f').type, (await back.get('f').text()).length);
const { createServer } = await import('node:http');
const server = createServer((req, res) => {
  const parts = [];
  req.on('data', (d) => parts.push(d)).on('end', () => {
    const body = Buffer.concat(parts);
    console.log(req.url, +req.headers['content-length'] === body.length, body.toString().replace(/undici-\d+/g, 'B').length);
    if (req.url === '/1') res.writeHead(307, { location: '/2' }).end(); else res.end('ok');
  });
}).listen(0, '127.0.0.1', async () => {
  const at = `http://127.0.0.1:${server.address().port}/1`;
  console.log(await (await fetch(at, { method: 'POST', body: form() })).text());
  console.log(await (await fetch(at, { method: 'POST', body: file })).text());
  server.closeAllConnections();
  server.close();
});
