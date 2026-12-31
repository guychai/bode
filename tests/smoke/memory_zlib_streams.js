// A server has two compression streams for each WebSocket, and most of them only see short messages: they take what these need, not tables for the largest window (which were 250 KB).
const assert = require('assert'), zlib = require('zlib');
const step = (s, data) => new Promise((resolve) => {
  const parts = [], on = (b) => parts.push(b);
  s.on('data', on);
  s.write(data);
  s.flush(zlib.constants.Z_SYNC_FLUSH, () => { s.off('data', on); resolve(Buffer.concat(parts)); });
});
(async () => {
  const COUNT = 1000, message = 'a short message, as most are. '.repeat(6), pairs = [];
  const pair = async () => {
    const d = zlib.createDeflateRaw(), i = zlib.createInflateRaw();
    assert.strictEqual(String(await step(i, await step(d, message))), message);
    pairs.push([d, i]);
  };
  for (let n = 0; n < 100; n++) await pair();
  const before = process.memoryUsage().rss;
  for (let n = 0; n < COUNT; n++) await pair();
  const each = (process.memoryUsage().rss - before) / COUNT / 1024;
  assert(each < 190, `${each.toFixed(0)} KB for each pair of streams`);
  // and one that began small goes on with more than a window
  const [d, i] = pairs[0], long = Array.from({ length: 30000 }, (_, k) => `${k * 7919 % 10007}`).join(' ');
  for (const part of [long.slice(0, 700), long.slice(0, 5000), long, message]) assert.strictEqual(String(await step(i, await step(d, part))), part);
  for (const p of pairs) for (const s of p) s.close();
  console.log('ok');
})();
