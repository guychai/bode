// A transaction over several files names a file in each of their journals, and counts as long as that does. SQLite believes only names of one form:
// with others it would undo such a transaction in one of the files, if the machine stopped just before the last journal was gone
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-two-files-')), names = new Set();
const watcher = fs.watch(dir, (_, name) => { if (name.includes('-mj')) names.add(name); });
setImmediate(() => {
  const db = new DatabaseSync(path.join(dir, 'a.db'));
  db.exec(`ATTACH '${path.join(dir, 'b.db')}' AS o; CREATE TABLE main.t(x); CREATE TABLE o.t(x)`);
  for (let i = 0; i < 40; i++) db.exec(`BEGIN; INSERT INTO main.t VALUES (${i}); INSERT INTO o.t VALUES (${i}); COMMIT`);
  db.close();
  setTimeout(() => {
    watcher.close();
    assert.ok(names.size >= 30, `${names.size}`);
    for (const name of names) assert.match(name, /^a\.db-mj[0-9A-F]{6}9[0-9A-F]{2}$/);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['a.db', 'b.db']);
    fs.rmSync(dir, { recursive: true });
    console.log('ok');
  }, 100);
});
