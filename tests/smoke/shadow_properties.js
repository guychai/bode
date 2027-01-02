// Properties on a ShadowRealm object, more than lie in an object itself: they are in a list beside it, while the object is used and while it is collected around.
'use strict';
const { spawnSync } = require('child_process');
if (process.argv[2] !== 'child') {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--experimental-shadow-realm', '--expose-gc', __filename, 'child'], { encoding: 'utf8' });
  console.log(status, stdout.trim(), stderr.trim());
  return;
}
const names = Array.from({ length: 24 }, (_, i) => `p${i}`), realm = new ShadowRealm();
const read = new Function('o', `return ${names.map((n) => `o.${n}`).join(' + ')};`);
for (const [i, n] of names.entries()) realm[n] = i;
let sum = 0;
for (let i = 0; i < 3000; i++) { realm.p20 = i; sum += read(realm); if (i % 1000 === 0) gc(); }
delete realm.p3; delete realm.p22;
realm.last = 'l';
gc();
console.log(sum, Object.keys(realm).length, realm.p3, realm.p22, realm.p21, realm.p23, realm.last, realm.evaluate('1 + 2'));
