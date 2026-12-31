// A tree is removed while somebody puts links in the place of its directories: what these lead to stays.
const fs = require('fs'), path = require('path'), os = require('os');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-')), tree = path.join(top, 'tree'), outside = path.join(top, 'outside'), COUNT = 3000;
const name = (i) => path.join(tree, `d${String(i).padStart(5, '0')}`), ends = [0, 1, 2, COUNT - 3, COUNT - 2, COUNT - 1].map(name);
fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'precious'), 'x'); fs.mkdirSync(tree);
for (let i = 0; i < COUNT; i++) { fs.mkdirSync(name(i)); fs.writeFileSync(path.join(name(i), 'f'), ''); }
fs.symlinkSync(outside, path.join(tree, 'link'));

let isOver = false;
const removed = fs.promises.rm(tree, { recursive: true }).catch(() => {}).then(() => { isOver = true; });
(function swap() {
  if (!isOver && ends.every((d) => fs.existsSync(path.join(d, 'f')))) { setImmediate(swap); return; }
  for (let i = 3; i < COUNT - 3; i++) { try { fs.renameSync(name(i), path.join(top, `away${i}`)); fs.symlinkSync(outside, name(i)); } catch { /* it is gone already */ } }
  removed.then(() => {
    console.log('what links lead to stays:', fs.existsSync(path.join(outside, 'precious')));
    fs.rmSync(top, { recursive: true });
    console.log('removed:', !fs.existsSync(top));
  });
})();
