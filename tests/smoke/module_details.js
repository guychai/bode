'use strict';
// Details of the module loader that no test of Node looks at. module_details.txt is what Node prints.
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module');
const { spawnSync } = require('child_process');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'module-details-')));
const write = (name, text) => { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const here = (text) => String(text).replaceAll(dir, 'DIR');
const say = (name, f) => { try { console.log(`${name}:`, f()); } catch (err) { console.log(`${name}:`, err.name, err.code, here(err.message).split('\n')[0]); } };
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

// a package that names itself is remembered, as all that was found
write('node_modules/own/package.json', JSON.stringify({ name: 'own', exports: { './x': './x.js' } }));
write('node_modules/own/x.js', 'exports.again = () => require("own/x") === exports;');
const own = Module.createRequire(path.join(dir, 'main.js'))('own/x');
say('a package that names itself', () => own.again());
say('what is remembered of it', () => Object.keys(Module._pathCache).filter((key) => key.startsWith('own/x')).length);

// URLs of other realms and libraries are URLs too
const foreign = vm.runInNewContext('({ href, protocol: "file:", pathname, hostname: "", host: "", search: "", hash: "", toString() { return href; } })', { href: `file://${dir}/main.js`, pathname: `${dir}/main.js` });
say('createRequire, a URL of another realm', () => here(Module.createRequire(foreign).resolve('own/x')));
say('createRequire, no URL', () => Module.createRequire({ href: 'file:///a' }));

// NODE_DEBUG=module says where modules are looked for
write('b.js', 'require("own/x");');
const main = write('a.js', 'require("./b"); require("./b"); require("fs"); try { require("missing"); } catch { }');
const { status, stderr } = spawnSync(process.execPath, [main], { env: { ...process.env, NODE_DEBUG: 'module' }, encoding: 'utf8' });
console.log(status);
for (const line of here(stderr).split('\n')) console.log(line.replace(/^MODULE \d+/, 'MODULE').replace(/ in \[(.*)\]$/, (all, list) => ` in [${list.split(',').filter((p) => p.startsWith('"DIR')).join()}]`));
