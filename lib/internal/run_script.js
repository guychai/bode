'use strict';
// `node --run name -- args`: runs a script of the nearest package.json in a shell, without what npm
// does around it.
const path = require('path');
const fs = require('fs');

/** One word for the shell. */
const quoted = (word) => word === '' ? "''" : /[\t\n\r "#$&'()*;<>?\\`|~]/.test(word) ? `'${word.replaceAll("'", "'\\''")}'` : word;
const reach = (p) => { try { return fs.statSync(p, { throwIfNoEntry: false }); } catch { return undefined; } }; // such as when it may not be read

/** Returns the exit code. */
module.exports = function runScript(name, args) {
  const fail = (message, code = 1) => { sys.rawDebug(message); return code; };
  let cwd;
  try { cwd = process.cwd(); } catch { return fail("Can't determine the current working directory\n"); }
  const bins = [];
  let dir = cwd, file;
  for (;; dir = path.dirname(dir)) {
    const bin = path.join(dir, 'node_modules', '.bin');
    if (reach(bin)?.isDirectory()) bins.push(bin);
    file = path.join(dir, 'package.json');
    if (reach(file)?.isFile()) break;
    if (path.dirname(dir) === dir) return fail(`Can't find package.json for directory ${cwd}\n`);
  }
  let scripts;
  try { ({ scripts } = JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return fail(`Can't parse ${file}\n`); }
  if (scripts === null || typeof scripts !== 'object' || Array.isArray(scripts)) return fail(`Can't find "scripts" field in ${file}\n`);
  const available = `Available scripts are:\n${Object.entries(scripts).filter(([, v]) => typeof v === 'string').map(([k, v]) => `  ${k}: ${v}\n`).join('')}`;
  if (name === '') return fail(`--run requires an argument\n\n${available}`, 9);
  if (!Object.hasOwn(scripts, name)) return fail(`Missing script: "${name}" for ${file}\n\n${available}`);
  if (typeof scripts[name] !== 'string') return fail(`Script "${name}" is unexpectedly malformed for ${file}\n`);
  const env = { ...process.env, NODE_RUN_SCRIPT_NAME: name, NODE_RUN_PACKAGE_JSON_PATH: file };
  env.PATH = [...bins, ...(env.PATH ? [env.PATH] : [])].join(path.delimiter);
  const { status, signal, error } = require('child_process').spawnSync('/bin/sh', ['-c', [scripts[name], ...args.map(quoted)].join(' ')], { cwd: dir, env, stdio: 'inherit' });
  if (error) return fail(`Can't run ${name}: ${error.message}\n`);
  return signal === null ? status : 128 + require('os').constants.signals[signal];
};
