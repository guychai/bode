// Native addons, from the binaries that their packages bring along.
const fs = require('fs'), os = require('os'), path = require('path');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'addons-'));
const uses = {
  async bcrypt(m) { return m.compare('a', await m.hash('a', 4)); },
  async argon2(m) { return m.verify(await m.hash('p'), 'p'); },
  async '@swc/core'(m) { return (await m.transform('let a: number = 1 ?? 2; export default a', { jsc: { parser: { syntax: 'typescript' }, target: 'es5' } })).code; },
  lightningcss: (m) => m.transform({ filename: 'a', code: Buffer.from('a{color:rgb(255,0,0)}'), minify: true }).code.toString(),
  bufferutil(m) { const b = Buffer.from([1, 2, 3, 4, 5]); m.unmask(b, Buffer.from([1, 1, 1, 1])); return b; },
  'utf-8-validate': (m) => m(Buffer.from('é')),
  async 'classic-level'(m) {
    const db = new m.ClassicLevel(path.join(temp, 'level')), found = [];
    await db.put('a', '1');
    await db.batch([{ type: 'put', key: 'b', value: '2' }]);
    for await (const entry of db.iterator()) found.push(entry);
    await db.close();
    return found;
  },
  async lmdb(m) { const db = m.open({ path: path.join(temp, 'lmdb') }); await db.put('k', { v: 1 }); const v = db.get('k'); await db.close(); return v; },
  async '@napi-rs/canvas'(m) { const c = m.createCanvas(20, 20), x = c.getContext('2d'); x.fillStyle = 'red'; x.fillRect(0, 0, 9, 9); return [...x.getImageData(1, 1, 1, 1).data, (await c.encode('png')).length]; },
  async snappy(m) { return m.uncompress(await m.compress('hello hello'), { asBuffer: false }); },
  async zeromq(m) {
    const push = new m.Push(), pull = new m.Pull();
    await push.bind('tcp://127.0.0.1:*');
    pull.connect(push.lastEndpoint);
    await push.send('yo');
    const [text] = await pull.receive();
    push.close();
    pull.close();
    return text.toString();
  },
  '@parcel/watcher': (m) => new Promise((resolve) => {
    const dir = path.join(temp, 'watched');
    fs.mkdirSync(dir);
    m.subscribe(dir, (err, events) => resolve(events.map((e) => e.type))).then((s) => { fs.writeFileSync(path.join(dir, 'a'), '1'); setTimeout(() => s.unsubscribe(), 500); });
  }),
};
const clean = () => fs.rmSync(temp, { recursive: true });
if (require.main !== module) module.exports = { uses, clean };
else (async () => {
  for (const [name, use] of Object.entries(uses)) console.log(name, await use(require(name)));
  clean();
})();
