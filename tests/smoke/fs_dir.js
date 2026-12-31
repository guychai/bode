'use strict';
// Directories read entry by entry: when they are read, in which order, and what is an error. fs_dir.txt is what Node prints.
const fs = require('fs'), os = require('os'), path = require('path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-dir-')));
const at = (...parts) => path.join(root, ...parts), plain = (text) => (typeof text === 'string' ? text.replaceAll(root, 'ROOT') : text);
const failed = (how, err) => `${how} ${err.name} [${err.code}] ${plain(err.message)}`;
const say = async (name, f) => { let r; try { r = f(); if (r instanceof Promise) r = await r.then((v) => ['resolves', v], (err) => failed('rejects', err)); } catch (err) { r = failed('throws', err); } console.log(`${name}:`, r); };
const wait = () => new Promise((resolve) => setTimeout(resolve, 20));
const names = (dir) => { const all = []; try { for (let e; (e = dir.readSync()) !== null;) all.push(plain(path.join(e.parentPath, e.name))); } finally { dir.closeSync(); } return all.sort().join(' '); };

(async () => {
  for (const dir of ['a', 'a/b', 'a/b/c', 'd']) fs.mkdirSync(at(dir));
  for (const file of ['1', 'a/2', 'a/b/3', 'a/b/c/4', 'd/5']) fs.writeFileSync(at(file), '');
  for (const bufferSize of [1, 2, 32]) await say(`recursive, ${bufferSize} at a time`, () => names(fs.opendirSync(root, { recursive: true, bufferSize })));
  await say('nothing there, and a wrong size', () => fs.opendirSync(at('nothing'), { bufferSize: 'x' }));
  await say('the same, later', () => fs.promises.opendir(at('nothing'), { bufferSize: 'x' }));
  await say('a file', () => fs.promises.opendir(at('1')));
  await say('a Buffer stays one', () => { const dir = fs.opendirSync(Buffer.from(root)); dir.closeSync(); return Buffer.isBuffer(dir.path) && plain(dir.path.toString()); });

  // it is read with the first entry that is asked for
  let dir = fs.opendirSync(root);
  fs.writeFileSync(at('late'), '');
  await say('made after it was opened', () => names(dir));
  dir = fs.opendirSync(at('d'));
  fs.rmSync(at('d'), { recursive: true });
  await say('removed after it was opened', () => names(dir));
  await say('removed on the way', () => { const seen = [], walk = fs.opendirSync(root, { recursive: true }); for (let e; (e = walk.readSync()) !== null;) { seen.push(e.name); if (e.name === 'late') fs.rmSync(at('late')); if (e.name === 'a') { fs.rmSync(at('a/2')); } } walk.closeSync(); return seen.sort().join(' '); });

  // closed
  dir = fs.opendirSync(root);
  dir.closeSync();
  for (const name of ['read', 'readSync', 'close', 'closeSync']) await say(`${name}, closed`, () => dir[name]());
  await say('read(undefined), closed', () => dir.read(undefined));
  for (const [name, f] of [['closed in its loop', (d) => d.closeSync()], ['closed in its loop, later', (d) => d.close()], ['left', () => {}]]) {
    await say(name, async () => { const d = fs.opendirSync(root); for await (const e of d) { void e; await f(d); if (name === 'left') break; } return 'fine'; });
  }

  // one after the other
  dir = fs.opendirSync(root);
  const seen = [];
  dir.read((err, e) => seen.push(e !== null));
  await say('readSync, while it is read', () => dir.readSync());
  await say('closeSync, while it is read', () => dir.closeSync());
  dir.read((err, e) => seen.push(e !== null));
  dir.close((err) => seen.push(err));
  await wait();
  console.log(seen);
  dir = fs.opendirSync(root);
  dir.readSync();
  await say('what was read already', async () => { const order = []; dir.read(() => order.push('entry')); process.nextTick(() => order.push('tick')); Promise.resolve().then(() => order.push('job')); await wait(); return order; });
  dir.closeSync();
  fs.rmSync(root, { recursive: true });
})();
