// The library goes by its own Buffer, whatever a program puts in its place, as some tests do to look like a browser.
const fs = require('fs'), zlib = require('zlib'), crypto = require('crypto'), { execFile, spawnSync } = require('child_process'), http = require('http'), { pipeline, Readable, PassThrough } = require('stream');
const real = Buffer, before = Object.getOwnPropertyDescriptor(globalThis, 'Buffer');
const say = (what, f) => { let r; try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; } console.log(`${what}: ${r}`); };
for (const other of [undefined, class Buffer { static from() { return 'other'; } }]) {
  globalThis.Buffer = other;
  say('the program has', () => Buffer === other && globalThis.Buffer === other);
  say('fs.writeSync', () => fs.writeSync(1, 'written\n'));
  say('fs.readFileSync', () => fs.readFileSync(__filename).constructor === real && fs.readFileSync(__filename, 'latin1').length > 100);
  say('zlib', () => zlib.gunzipSync(zlib.gzipSync('text')).toString());
  say('crypto', () => crypto.createHash('sha1').update('a').digest('hex') + crypto.scryptSync('a', 'b', 4).toString('hex'));
  say('spawnSync', () => spawnSync('echo', ['a']).stdout.toString().trim());
}
delete globalThis.Buffer;
say('deleted', () => typeof Buffer);
say('fs.writeSync', () => fs.writeSync(1, 'written\n'));
globalThis.Buffer = undefined;
execFile('echo', ['b'], (e, out) => {
  console.log('execFile:', e?.message ?? out.trim());
  pipeline(Readable.from(['a', 'b']), zlib.createGzip(), zlib.createGunzip(), new PassThrough(), (e) => {
    console.log('pipeline:', e?.message ?? 'done');
    fs.promises.readFile(__filename).then((b) => console.log('fs.promises:', b.constructor === real), (e) => console.log('fs.promises:', e.message)).finally(() => {
      Object.defineProperty(globalThis, 'Buffer', before);
      const now = Object.getOwnPropertyDescriptor(globalThis, 'Buffer');
      console.log(typeof now.get, typeof now.set, now.enumerable, now.configurable);
      globalThis.Buffer = undefined;
      const server = http.createServer((q, r) => q.on('data', () => {}).on('end', () => r.end('body'))).listen(0, () => {
        http.request({ port: server.address().port, method: 'POST' }, (r) => { let n = 0; r.on('data', (c) => { n += c.length; }).on('end', () => { console.log('http:', n); server.close(); }); }).end('sent');
      });
    });
  }).resume();
});
