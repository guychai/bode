// A registry for npm with a few packages of our own, on 127.0.0.1:4873. What is published to it is there from then on.
const http = require('http'), zlib = require('zlib'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const HERE = 'http://127.0.0.1:4873/';

function tar(files) {
  const parts = [];
  for (const [name, text, mode = 0o644] of files) {
    const data = Buffer.from(text), head = Buffer.alloc(512);
    const field = (at, t) => head.write(t, at, 'latin1');
    const long = `package/${name}`, cut = long.length > 99 ? long.lastIndexOf('/', 150) : -1;
    field(0, long.slice(cut + 1)); if (cut > 0) field(345, long.slice(0, cut));
    field(100, mode.toString(8).padStart(7, '0')); field(108, '0000000'); field(116, '0000000');
    field(124, data.length.toString(8).padStart(11, '0')); field(136, '03000000000'); field(148, '        '); field(156, '0'); field(257, 'ustar\x0000');
    field(148, `${head.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `);
    parts.push(head, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return zlib.gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
}
const docs = {}, tarballs = {};
function add(manifest, tarball) {
  const { name, version } = manifest, file = `${name.split('/').pop()}-${version}.tgz`, doc = docs[name] ??= { name, 'dist-tags': {}, versions: {}, time: {} };
  tarballs[`${name}/-/${file}`] = tarball;
  doc.versions[version] = { ...manifest, dist: { tarball: `${HERE}${name}/-/${file}`, shasum: crypto.hash('sha1', tarball), integrity: `sha512-${crypto.hash('sha512', tarball, 'base64')}` } };
  if (manifest.scripts?.install || manifest.scripts?.preinstall || manifest.scripts?.postinstall) doc.versions[version].hasInstallScript = true;
  doc['dist-tags'].latest = version; doc.time[version] = '2020-01-01T00:00:00.000Z';
}
const make = (manifest, files = {}) => add(manifest, tar([['package.json', JSON.stringify(manifest)], ...Object.entries(files).map(([n, t]) => [n, t, n.startsWith('bin') ? 0o755 : 0o644])]));
const says = (t) => ({ 'index.js': `module.exports = ${JSON.stringify(t)};\n` });
for (const v of ['1.0.0', '1.1.0', '2.0.0']) make({ name: 'left', version: v, license: 'MIT', funding: 'https://example.com/fund' }, says(`left ${v}`));
make({ name: 'right', version: '1.0.0', dependencies: { left: '^1.0.0' }, bin: { right: 'bin/right.js' } }, { ...says('right'), 'bin/right.js': '#!/usr/bin/env node\nconsole.log("right says", require("left"), process.argv.slice(2));\n' });
make({ name: '@our/scoped', version: '3.1.4', type: 'module', exports: './main.js', dependencies: { right: '1' }, peerDependencies: { left: '2' }, optionalDependencies: { onlywin: '1' } }, { 'main.js': 'import l from "left"; import r from "right"; export default [l, r];' });
make({ name: 'onlywin', version: '1.0.0', os: ['win32'] }, says('win'));
const note = (w) => `node -e "require('fs').appendFileSync('ran.txt','${w} '+process.env.npm_lifecycle_event+' '+process.env.npm_package_name+'\\n')"`;
make({ name: 'scripts', version: '1.0.0', scripts: { preinstall: note('a'), install: note('b'), postinstall: `${note('c')} && node say.js`, prepare: note('never') } }, { ...says('scripts'), 'say.js': 'console.log("installed by", process.env.npm_config_user_agent?.split("/")[0]);' });
make({ name: 'native', version: '1.0.0', gypfile: true, scripts: { install: 'node-gyp rebuild' }, main: 'index.js' }, { 'index.js': 'module.exports = require("./build/Release/native.node").answer();',
  'binding.gyp': '{"targets":[{"target_name":"native","sources":["native.c"]}]}', 'native.c': '#include <node_api.h>\nstatic napi_value answer(napi_env e, napi_callback_info i) { napi_value v; napi_create_int32(e, 42, &v); return v; }\nNAPI_MODULE_INIT() { napi_value f; napi_create_function(env, "answer", NAPI_AUTO_LENGTH, answer, 0, &f); napi_set_named_property(env, exports, "answer", f); return exports; }\n' });
make({ name: 'create-thing', version: '1.0.0', bin: 'bin.js' }, { 'bin.js': '#!/usr/bin/env node\nrequire("fs").writeFileSync("thing.txt", process.argv.slice(2).join()); console.log("made a thing", process.argv.slice(2));\n' });
make({ name: 'breaks', version: '1.0.0', scripts: { postinstall: 'node -e "console.error(\'it breaks\'); process.exit(3)"' } }, says('breaks'));
// the package managers themselves, for corepack, where they are (tools/packtest.sh has none)
const walk = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
for (const n of ['yarn', 'pnpm'].filter((n) => fs.existsSync(path.join(__dirname, 'node_modules', n)))) { const at = path.join(__dirname, 'node_modules', n), files = walk(at); let packed;
  add(JSON.parse(fs.readFileSync(path.join(at, 'package.json'))), Buffer.alloc(0));
  const key = Object.keys(tarballs).findLast((k) => k.startsWith(`${n}/`));
  Object.defineProperty(tarballs, key, { get: () => packed ??= tar(files.map((f) => [path.relative(at, f), fs.readFileSync(f), fs.statSync(f).mode & 0o777])) });
  const dist = Object.values(docs[n].versions)[0].dist; Object.defineProperty(dist, 'integrity', { enumerable: true, get: () => `sha512-${crypto.hash('sha512', tarballs[key], 'base64')}` }); Object.defineProperty(dist, 'shasum', { enumerable: true, get: () => crypto.hash('sha1', tarballs[key]) }); }

http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, HERE).pathname.slice(1));
  const json = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  if (req.method === 'PUT') {
    const parts = [];
    req.on('data', (d) => parts.push(d)).on('end', () => {
      const doc = JSON.parse(Buffer.concat(parts)), [version] = Object.keys(doc.versions), [file] = Object.keys(doc._attachments);
      if (docs[doc.name]?.versions[version]) return json(403, { error: 'You cannot publish over the previously published versions' });
      add(doc.versions[version], Buffer.from(doc._attachments[file].data, 'base64'));
      json(201, { ok: true });
    });
  } else if (tarballs[name]) res.end(tarballs[name]);
  else if (docs[name]) json(200, docs[name]);
  else if (docs[name.slice(0, name.lastIndexOf('/'))]) { const [d, v] = [docs[name.slice(0, name.lastIndexOf('/'))], name.split('/').pop()]; const m = d.versions[d['dist-tags'][v] ?? v]; m ? json(200, m) : json(404, { error: 'not found' }); }
  else json(404, { error: 'not found' });
}).listen(4873, '127.0.0.1');
