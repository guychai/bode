// Files of t.assert.snapshot(): names and texts in them, and errors of files that cannot be read or written.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-snap-')), file = path.join(dir, 'a.js'), kept = `${file}.snapshot`;

const source = (more, tests) => `const { test, snapshot } = require('node:test');\n${more}\n${tests}\n`;
function run(label, text, ...args) {
  fs.writeFileSync(file, text);
  const { status, stdout } = spawnSync(process.execPath, ['--test-reporter=tap', ...args, file], { encoding: 'utf8' });
  console.log(`== ${label} ${status}\n${stdout.replaceAll(dir, 'DIR').split('\n').filter((l) => /^ *(not ok|ok|error:|'|\+|-(?!--))/.test(l) && !/node:/.test(l)).join('\n')}`);
}
const odd = 'test(\'quote " line \\n slash \\\\ tick ` and ${x}\', (t) => { t.assert.snapshot(\'text " ` ${y} \\\\ \\n\'); t.assert.snapshot({ a: 1 }); });';
run('new', source('', odd), '--test-update-snapshots');
console.log(fs.readFileSync(kept, 'utf8'));
run('same', source('', odd));
run('other', source('', odd.replace('text "', 'texts "')));
const plain = "test('plain', (t) => { t.assert.snapshot(1); });";
for (const [label, text] of Object.entries({ syntax: 'exports[', nothing: 'exports = null', globals: 'exports[`plain 1`] = typeof process', number: 'exports[`plain 1`] = 5' })) {
  fs.writeFileSync(kept, text);
  run(label, source('', plain));
}
run('cannot write', source("snapshot.setResolveSnapshotPath(() => '/proc/none/x');", plain), '--test-update-snapshots');
run('asked once', source("snapshot.setResolveSnapshotPath((f) => { console.log(\"'asked\"); return `${f}.mine`; });", `${plain}\n${plain.replace('plain', 'b')}`), '--test-update-snapshots');
fs.rmSync(dir, { recursive: true });
