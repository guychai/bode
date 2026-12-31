'use strict';
// The events of fs.watch() for folders: which come, how many, and that chmod() of a folder is a 'rename', as libuv has it.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function check(name, prepare, steps, wanted) {
  const dir = path.join(root, name), events = [];
  fs.mkdirSync(dir);
  prepare?.(dir);
  const watcher = fs.watch(dir, (type, file) => events.push(`${type}:${file}`));
  for (const step of steps) { step(dir); await sleep(15); }
  for (let i = 0; i < 200 && events.length < wanted.length; i++) await sleep(15);
  await sleep(15);
  watcher.close();
  assert.deepStrictEqual(events, wanted, name);
}
(async () => {
  const sub = (dir) => fs.mkdirSync(`${dir}/s`);
  await check('mode', sub, [(dir) => fs.chmodSync(`${dir}/s`, 0o700)], ['rename:s']);
  await check('own', null, [(dir) => fs.chmodSync(dir, 0o700)], ['rename:own']);
  await check('gone', null, [(dir) => fs.rmdirSync(dir)], ['rename:gone', 'rename:gone']); // the second is the end of the watch
  await check('moved', null, [(dir) => fs.renameSync(dir, `${dir}2`), (dir) => fs.writeFileSync(`${dir}2/x`, '')], ['rename:moved', 'rename:x']);
  await check('files', (dir) => fs.writeFileSync(`${dir}/a`, 'a'),
    [(dir) => fs.linkSync(`${dir}/a`, `${dir}/b`), (dir) => fs.unlinkSync(`${dir}/a`), (dir) => fs.truncateSync(`${dir}/b`)], ['rename:b', 'rename:a', 'change:b']);
  fs.rmSync(root, { recursive: true });
  console.log('ok');
})();
