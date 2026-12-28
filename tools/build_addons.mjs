// Builds the native addons of Node's test suites (test/js-native-api, test/node-api, test/addons), and the library that
// test/ffi calls, with the system's compiler
// and Node's own headers, as `make build-addons` does in Node. bode itself needs neither: this is for the tests only.
//
//   node tools/build_addons.mjs [test/<suite>/<directory>...]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const NODE_DIR = process.env.BODE_NODE_TESTS || path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'third_party/node');
const TEST = path.join(NODE_DIR, 'test');
export const ADDON_SUITES = ['js-native-api', 'node-api', 'addons'];
/** The library of a suite that is not made of addons. */
export const FIXTURES = { ffi: 'ffi/fixture_library' };
const INCLUDES = ['src', 'deps/uv/include', 'deps/v8/include', 'deps/zlib'].map((d) => path.join(NODE_DIR, d));

const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() === true;
export const addonDirs = (suite) => (isDir(path.join(TEST, suite)) ? fs.readdirSync(path.join(TEST, suite)).filter((d) => isDir(path.join(TEST, suite, d))).map((d) => `${suite}/${d}`) : []);

/** A .gyp file is a Python literal: with comments, which JavaScript does not have, it is one of ours too. */
function readGyp(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|#.*/g, (all, string) => string ?? '')
    .replace(/(['"])\s*\n\s*\1/g, ''); // strings next to each other are one
  return vm.runInNewContext(`(${text})`);
}

function command(cmd, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', () => resolve(`${cmd} not found`));
    child.on('close', (code) => resolve(code === 0 ? undefined : err || `exit ${code}`));
  });
}

/** `sources` of a target, with those that its conditions add on Linux. */
const sourcesOf = (target) => [...(target.sources ?? []), ...(target.conditions ?? []).flatMap(([when, then, otherwise]) => {
  const part = when.replaceAll(' ', '') === 'OS=="linux"' ? then : when.startsWith('OS in "aix') ? otherwise : undefined;
  return part === undefined ? [] : sourcesOf(part);
})];

/** Builds the targets of one directory that are not up to date. Returns { target: error } of those that failed. */
async function buildDir(dir) {
  const cwd = path.join(TEST, dir), gyp = path.join(cwd, 'binding.gyp'), failed = {};
  if (!fs.existsSync(gyp)) return failed;
  const out = path.join(cwd, 'build/Release'), { targets } = readGyp(gyp);
  for (const target of targets) {
    const sources = sourcesOf(target);
    if (target.type === 'none' || sources.length === 0) continue;
    const file = path.join(out, `${target.target_name}.${target.type === 'shared_library' ? 'so' : 'node'}`);
    const built = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const newest = Math.max(...[gyp, ...sources.map((s) => path.join(cwd, s))].map((f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0));
    if (built > newest) continue;
    fs.mkdirSync(out, { recursive: true });
    const cpp = sources.some((s) => /\.(cc|cpp)$/.test(s));
    const args = ['-shared', '-fPIC', '-pthread', '-O1', '-w', ...(cpp ? ['-std=gnu++20', '-fno-exceptions'] : []), `-DNODE_GYP_MODULE_NAME=${target.target_name}`, '-DBUILDING_NODE_EXTENSION',
      ...(target.defines ?? []).map((d) => `-D${d}`), ...INCLUDES.map((d) => `-I${d}`), ...sources, '-o', `${file}.${process.pid}.new`];
    const error = await command(cpp ? 'g++' : 'gcc', args, cwd);
    if (error) failed[target.target_name] = error; else fs.renameSync(`${file}.${process.pid}.new`, file);
  }
  const place = (p) => path.resolve(cwd, p.replace('<(PRODUCT_DIR)', out).replace('<(source_dir)', cwd));
  for (const { files, destination } of targets.flatMap((t) => t.copies ?? [])) {
    fs.mkdirSync(place(destination), { recursive: true });
    for (const file of files) if (fs.existsSync(place(file))) fs.copyFileSync(place(file), path.join(place(destination), path.basename(file)));
  }
  return failed;
}

/** Builds what is in `dirs` ("node-api/test_buffer"); returns the errors by directory. */
export async function buildAddons(dirs, jobs = 2) {
  const failed = new Map(), left = [...dirs];
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (left.length > 0) {
      const dir = left.shift(), errors = await buildDir(dir);
      if (Object.keys(errors).length > 0) failed.set(dir, errors);
    }
  }));
  return failed;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const named = process.argv.slice(2).map((d) => d.replace(/^(third_party\/node\/)?test\//, '').replace(/\/$/, ''));
  const dirs = named.length > 0 ? named.flatMap((d) => (d.includes('/') ? [d] : addonDirs(d))) : [...ADDON_SUITES.flatMap(addonDirs), ...Object.values(FIXTURES)];
  const failed = await buildAddons(dirs, Math.min(os.cpus().length, 2));
  for (const [dir, errors] of failed) for (const [target, error] of Object.entries(errors)) console.log(`${dir}: ${target}: ${error.split('\n').find((l) => /error/.test(l)) ?? error}`);
  console.log(`${dirs.length - failed.size} of ${dirs.length} directories built`);
}
