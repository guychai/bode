// What programs can see of the globals and the public modules, against Node: keys, attributes, prototypes, names and lengths of functions, order of keys.
//   node tools/surfacetest.mjs [--bin PATH] [--list] [--flag FLAG]... [TEXT...]
// tests/surface/stays.txt has the differences that stay, each under its reason. A difference that is not in there is a failure, and so is one in there that is gone.
// Both run with each FLAG, for what is there with a flag only.
// --list prints all differences as they stand in that file, with TEXT those that contain it.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
let bin = resolve(root, 'bode'), list = false;
const texts = [], flags = [];
while (args.length) { const a = args.shift(); if (a === '--bin') bin = resolve(args.shift()); else if (a === '--list') list = true; else if (a === '--flag') flags.push(args.shift()); else texts.push(a); }

const env = { ...process.env, NODE_OPTIONS: '', NODE_NO_WARNINGS: '1' };
const walk = (program) => new Map(JSON.parse(execFileSync(program, [...flags, resolve(root, 'tests/surface/walk.js')], { env, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] })));
const node = walk(process.execPath), bode = walk(bin);

const found = [];
// what is missing, too much or of another kind is told once, without what is in it
const missing = new Set(), extra = new Set();
const told = (set, what) => { for (let i = what.length; (i = Math.max(what.lastIndexOf('.', i - 1), what.lastIndexOf('[', i - 1), what.lastIndexOf(' ', i - 1))) > 0;) if (set.has(what.slice(0, i))) return true; return false; };
const note = (set, what) => set.add(what).add(what.replace(/ itself$/, ''));
for (const [what, text] of node) {
  if (typeof text !== 'string') continue;
  const ours = bode.get(what);
  if (ours === undefined) { if (!told(missing, what)) found.push(`missing ${what}`); note(missing, what); } else if (ours !== text) {
    found.push(`differs ${what}: ${text} | ${ours}`);
    const inner = what.endsWith(' itself') ? what.replace(/ itself$/, '.__proto__') : what;
    missing.add(inner); extra.add(inner);
  }
}
for (const what of bode.keys()) if (!node.has(what)) { if (!told(extra, what) && !what.endsWith(' order')) found.push(`extra ${what}`); note(extra, what); }
for (const [what, keys] of node) {
  if (typeof keys === 'string' || !bode.has(what)) continue;
  const theirs = keys.filter((k) => bode.get(what).includes(k)), ours = bode.get(what).filter((k) => keys.includes(k));
  const at = theirs.findIndex((k, i) => k !== ours[i]);
  if (at >= 0) found.push(`${what.replace(/ order$/, '').replace(/^/, 'order ')}: ${theirs[at]} | ${ours[at]}`);
}

if (list) { for (const f of found) if (texts.every((t) => f.includes(t))) console.log(f); process.exit(0); }

const stays = new Set();
let reason = '', bad = 0;
const fail = (text) => { bad++; console.log(text); };
for (const line of readFileSync(resolve(root, 'tests/surface/stays.txt'), 'utf8').split('\n')) {
  if (line === '') reason = ''; else if (line.startsWith('# ')) reason += line; else { if (!reason) fail(`no reason is given for: ${line}`); stays.add(line); }
}
for (const f of found) if (!stays.has(f)) fail(`new: ${f}`);
const now = new Set(found);
for (const f of stays) if (!now.has(f)) fail(`gone, to be taken out of tests/surface/stays.txt: ${f}`);
console.log(`${node.size} things looked at, ${found.length} differences, ${stays.size} of them known${bad ? `; ${bad} failures` : ''}`);
process.exit(bad ? 1 : 0);
