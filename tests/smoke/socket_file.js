// The file of a local socket goes when its handle is closed: the one that was bound, whatever became of the server.
const net = require('net'), fs = require('fs'), path = require('path');
const { once } = require('events');
const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sf-')), there = (n) => fs.existsSync(path.join(dir, n));
process.chdir(dir);
(async () => {
  const listening = async (...args) => { const s = net.createServer().listen(...args); await once(s, 'listening'); return s; };
  const bound = new net.BoundSocket({ path: path.join(dir, 'b') });
  console.log('bound', there('b')); bound.close(); console.log('closed', there('b'));
  const rel = await listening({ path: 'rel', readableAll: true });
  console.log((fs.statSync('rel').mode & 0o777).toString(8), rel.address());
  fs.writeFileSync('other', ''); rel._pipeName = 'other'; rel.close(); console.log('rel', there('rel'), 'other', there('other'));
  const adopts = await listening(new net.BoundSocket({ path: path.join(dir, 'c') }));
  console.log(adopts.address() === path.join(dir, 'c')); adopts.close(); console.log('adopted', there('c'));
  const alone = await listening('q'), handle = alone._handle;
  alone._handle = null; handle.close(); console.log('its handle closed', there('q'));
  const first = await listening('q'), second = net.createServer().listen('q');
  console.log((await once(second, 'error'))[0].code, there('q')); first.close(); console.log('closed', there('q'));
  const abstract = await listening('\0bode-' + process.pid); abstract.close(); await once(abstract, 'close');
  console.log(fs.readdirSync('.'));
  process.chdir('/'); fs.rmSync(dir, { recursive: true });
})();
