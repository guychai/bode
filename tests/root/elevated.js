// A program with more rights than whoever starts it takes no orders from their variables: what to load, whom to trust, where to write. Set-group-ID and set-user-ID copies of this program,
// which is only done where tools/roottest.sh may run.
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const dir = process.argv[2], bin = path.join(dir, 'raised'), file = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return path.join(dir, name); };
const preload = file('preload.js', "console.log('loaded by NODE_OPTIONS');");
const program = file('program.js', `
const { globalPaths } = require('module');
console.log('ids differ:', process.getuid() !== process.geteuid(), process.getgid() !== process.getegid());
console.log('NODE_PATH:', globalPaths.includes('/given'), 'HOME:', globalPaths.some((p) => p.startsWith('/given')), 'tmpdir:', require('os').tmpdir());
console.log('extra certificates:', require('tls').getCACertificates('extra').length, 'cache:', require('module').getCompileCacheDir() !== undefined);
console.log('still in process.env:', process.env.NODE_PATH);
process.emitWarning('a warning');`);
const env = { NODE_OPTIONS: `--require ${preload}`, NODE_PATH: '/given', HOME: '/given', TMP: '/given', NODE_EXTRA_CA_CERTS: path.join(dir, 'none.pem'), NODE_COMPILE_CACHE: path.join(dir, 'cache'), NODE_REDIRECT_WARNINGS: path.join(dir, 'warnings') };
fs.copyFileSync(process.execPath, bin);
let effective = 0;
for (const [name, gid, mode] of [['ordinary', 0, 0o755], ['set-group-ID', 3, 0o2755], ['set-user-ID', 0, 0o4755]]) {
  fs.chownSync(bin, 0, gid); // (this takes the bits away, so the mode comes after it)
  fs.chmodSync(bin, mode);
  const r = spawnSync(bin, [program], { env, uid: 1, gid: 1, cwd: '/', encoding: 'utf8' });
  if (/ids differ: .*true/.test(r.stdout)) effective++;
  console.log(`-- ${name}: exit ${r.status}\n${r.stdout}written: ${['cache', 'warnings'].map((f) => fs.existsSync(path.join(dir, f)))} warned: ${/a warning/.test(r.stderr)}`);
  for (const f of ['cache', 'warnings']) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
}
fs.rmSync(bin);
if (effective !== 2) { console.log('such bits have no effect here'); process.exitCode = 1; }
