// The first chunk of blob.stream() is there without a turn of the event loop, the end comes later; and a request over HTTP/2 whose body is a blob goes out
// together with it, so that a server that answers at once has the body before the client has the answer.
import assert from 'node:assert';
import { once } from 'node:events';
import http2 from 'node:http2';
import { setImmediate as turn, setTimeout as wait } from 'node:timers/promises';

let turns = 0;
const count = () => { turns++; if (turns < 1000) setImmediate(count); };
setImmediate(count);

for (const make of [() => new Blob(['asd']), () => new File(['asd'], 'a.txt'), () => new Blob(['xasd']).slice(1), () => new Blob([new Blob(['asd'])])]) {
  const reader = make().stream().getReader(), at = turns;
  const { value, done } = await reader.read();
  assert.strictEqual(turns, at);
  assert.deepStrictEqual([Buffer.from(value).toString(), done], ['asd', false]);
  assert.strictEqual((await reader.read()).done, true);
  assert.notStrictEqual(turns, at);
}

// nothing in it: the end is there at once
{
  const at = turns;
  assert.deepStrictEqual(await new Blob([]).stream().getReader().read(), { value: undefined, done: true });
  assert.strictEqual(turns, at);
}

// several parts keep their order, however slowly they are read; into a buffer of the reader as well
{
  const parts = ['one', 'two', 'x'.repeat(100000), '', 'three'], text = parts.join('');
  let got = '';
  for await (const chunk of new Blob(parts).stream()) { got += Buffer.from(chunk); await wait(2); }
  assert.strictEqual(got, text);
  const reader = new Blob(parts).stream().getReader({ mode: 'byob' });
  for (got = ''; ;) { const { value, done } = await reader.read(new Uint8Array(1000)); if (done) break; got += Buffer.from(value); }
  assert.strictEqual(got, text);
}

// who stops in the middle gets no error later, neither before the next chunk was read ahead nor after it
for (const waits of [0, 1, 3]) {
  const reader = new Blob(['one', 'two', 'three']).stream().getReader();
  assert.strictEqual(Buffer.from((await reader.read()).value).toString(), 'one');
  for (let i = 0; i < waits; i++) await turn();
  await reader.cancel();
  assert.deepStrictEqual(await reader.read(), { value: undefined, done: true });
  await turn();
}
for await (const chunk of new Blob(['one', 'two']).stream()) { assert.strictEqual(chunk.length, 3); break; }

const server = http2.createServer();
let body = '';
server.on('stream', (s) => { s.setEncoding('utf8'); s.on('data', (c) => { body += c; }); s.respond({ ':status': 200 }); s.end('hello'); });
server.listen(0);
await once(server, 'listening');
const session = http2.connect(`http://localhost:${server.address().port}`);
for (let i = 0; i < 5; i++) {
  body = '';
  const request = session.request({ ':method': 'POST', ':path': '/' }, { endStream: false });
  const answered = once(request, 'end').then(() => body);
  request.resume();
  for await (const chunk of new Blob(['asd']).stream()) request.write(chunk);
  request.end();
  assert.strictEqual(await answered, 'asd');
}
session.close();
server.close();
console.log('ok');
