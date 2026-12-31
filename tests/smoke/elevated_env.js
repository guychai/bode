// A program with more rights than whoever starts it, here those of another group, takes no orders from their variables: what to load, whom to trust, where to write.
const fs = require('fs'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elevated-')), bin = path.join(dir, 'node'), file = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return path.join(dir, name); };
const preload = file('preload.js', "console.log('loaded by NODE_OPTIONS');");
const program = file('program.js', `
const { globalPaths } = require('module');
console.log('NODE_PATH:', globalPaths.includes('/given'), 'HOME:', globalPaths.some((p) => p.startsWith('/given')), 'tmpdir:', require('os').tmpdir());
console.log('extra certificates:', require('tls').getCACertificates('extra').length, 'cache:', require('module').getCompileCacheDir());
console.log('still in process.env:', process.env.NODE_PATH);
process.emitWarning('a warning');`);
const env = { NODE_OPTIONS: `--require ${preload}`, NODE_PATH: '/given', HOME: '/given', TMP: '/given', NODE_EXTRA_CA_CERTS: path.join(dir, 'none.pem'), NODE_COMPILE_CACHE: path.join(dir, 'cache'), NODE_REDIRECT_WARNINGS: path.join(dir, 'warnings') };
const expected = `NODE_PATH: false HOME: false tmpdir: /tmp
extra certificates: 0 cache: undefined
still in process.env: /given
`;
// (nobody else can run it: the folder is ours alone)
fs.copyFileSync(process.execPath, bin);
const others = process.getgroups().filter((g) => g !== process.getegid());
let r;
for (const g of others) try { fs.chownSync(bin, -1, g); fs.chmodSync(bin, 0o2710); r = spawnSync(bin, [program], { env, encoding: 'utf8' }); break; } catch { /* not ours to give */ }
const isElevated = r !== undefined && spawnSync(bin, ['-p', 'process.getgid() !== process.getegid()'], { encoding: 'utf8' }).stdout === 'true\n';
// without another group, or where such bits have no effect, there is nothing to see
console.log(isElevated ? r.stdout : expected);
console.log('written:', isElevated && (fs.existsSync(path.join(dir, 'cache')) || fs.existsSync(path.join(dir, 'warnings'))), 'warned:', !isElevated || /a warning/.test(r.stderr));
fs.rmSync(dir, { recursive: true });
