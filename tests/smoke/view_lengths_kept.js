// A startup snapshot in which a buffer was detached and another one made shorter: hot code of the restored program must not believe what their views say.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-views-')), entry = path.join(dir, 'entry.js'), blob = path.join(dir, 'blob');
fs.writeFileSync(entry, `
  const gone = new Uint8Array(16), cut = new Uint16Array(new ArrayBuffer(16, { maxByteLength: 32 }), 0, 4);
  structuredClone(gone.buffer, { transfer: [gone.buffer] });
  cut.buffer.resize(4);
  require('v8').startupSnapshot.setDeserializeMainFunction(() => {
    for (const [late, whole] of [[gone, new Uint8Array(5)], [cut, new Uint16Array(5)]]) for (const name of ['byteLength', 'byteOffset', 'length']) {
      const sum = Function('l', 'n', 'let s = 0; for (let i = 0; i < n; i++) s = (s + l[i & 1].' + name + ') | 0; return s;');
      for (let k = 0; k < 30; k++) sum([whole, whole], 5000);
      console.log(name, sum([whole, whole], 5000), sum([whole, late], 5000), sum([late, late], 5000));
    }
  });`);
for (const args of [['--snapshot-blob', blob, '--build-snapshot', entry], ['--snapshot-blob', blob]]) {
  const { stdout, stderr, status } = spawnSync(process.execPath, args, { encoding: 'utf8' });
  console.log(status, stdout);
  if (status !== 0) console.log(stderr);
}
fs.rmSync(dir, { recursive: true });
