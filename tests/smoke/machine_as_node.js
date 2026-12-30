'use strict';
// What programs hear of the machine: processors that they may use, the addresses of its interfaces, its load, and its users.
const assert = require('assert'), os = require('os'), fs = require('fs'), net = require('net'), { execFileSync, spawnSync } = require('child_process');

const n = os.availableParallelism();
assert.ok(Number.isInteger(n) && n >= 1 && n <= os.cpus().length);
assert.strictEqual(navigator.hardwareConcurrency, n);
// bound to one processor, a program gets one
const first = /^Cpus_allowed_list:\s*(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1];
const bound = spawnSync('taskset', ['-c', first, process.execPath, '-p', 'require("os").availableParallelism()'], { encoding: 'utf8' });
if (bound.error === undefined) assert.strictEqual(bound.stdout, '1\n', bound.stderr);

const load = os.loadavg();
assert.strictEqual(load.length, 3);
for (const x of load) assert.strictEqual(x, +x.toFixed(2));

const all = os.networkInterfaces();
for (const [name, list] of Object.entries(all)) {
  const mac = fs.readFileSync(`/sys/class/net/${name.replace(/:.*/, '')}/address`, 'utf8').trim() || '00:00:00:00:00:00';
  for (const { address, netmask, family, mac: given, internal, cidr, scopeid } of list) {
    assert.strictEqual(net.isIP(address), family === 'IPv4' ? 4 : 6);
    assert.strictEqual(net.isIP(netmask), family === 'IPv4' ? 4 : 6);
    assert.strictEqual(typeof internal, 'boolean');
    assert.strictEqual(given, mac);
    assert.strictEqual(typeof scopeid, family === 'IPv4' ? 'undefined' : 'number');
    const bits = +cidr.slice(address.length + 1);
    assert.strictEqual(cidr, `${address}/${bits}`);
    if (family === 'IPv4') assert.strictEqual(netmask.split('.').reduce((sum, b) => sum + (+b).toString(2).replaceAll('0', '').length, 0), bits);
  }
}
assert.ok((all.lo ?? []).every((a) => a.internal));
// every address that the kernel has on an interface that runs is there
let shown;
try { shown = execFileSync('ip', ['-o', '-4', 'addr', 'show', 'up'], { encoding: 'utf8' }); } catch { shown = ''; }
for (const [, name, address, bits] of shown.matchAll(/^\d+: (\S+)\s+inet ([\d.]+)\/(\d+)/gm)) {
  if (fs.readFileSync(`/sys/class/net/${name}/carrier`, 'utf8').trim() !== '1') continue;
  assert.ok(Object.values(all).flat().some((a) => a.address === address && a.cidr === `${address}/${bits}`), `${name} ${address}`);
}

const me = os.userInfo();
assert.strictEqual(me.uid, process.getuid());
assert.strictEqual(me.gid, +execFileSync('id', ['-g'], { encoding: 'utf8' }));
assert.strictEqual(me.username, execFileSync('id', ['-un'], { encoding: 'utf8' }).trim());
console.log('ok');
