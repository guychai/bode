'use strict';
// The promise of a module's evaluation, also of one that is not JavaScript, is told to promise hooks.
const { spawnSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const dir = mkdtempSync(join(tmpdir(), 'promises-'));
const files = { 'one.mjs': 'export const a = 1;', 'two.mjs': 'import { a } from "./one.mjs"; console.log(a);', 'cjs.cjs': 'module.exports = 5;', 'three.mjs': 'import os from "node:os"; import x from "./cjs.cjs"; console.log(typeof os, x);',
  'four.cjs': 'console.log(require("./two.mjs"));', 'bad.mjs': 'import "./throws.cjs";', 'throws.cjs': 'throw new Error("no")' };
for (const name in files) writeFileSync(join(dir, name), files[name]);
for (const name of ['two.mjs', 'three.mjs', 'four.cjs', 'bad.mjs']) {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--trace-promises', join(dir, name)], { encoding: 'utf8' });
  console.log(name, status, JSON.stringify(stdout), stderr.match(/\] created promise #/g)?.length > 0, /unhandled/i.test(stderr), name === 'bad.mjs' ? '' : stderr.match(/\] created promise #/g).length);
}
rmSync(dir, { recursive: true });
