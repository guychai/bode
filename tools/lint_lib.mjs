#!/usr/bin/env node
// Quick checks on lib/: every file parses, every internal require exists, and every error code
// used is defined in lib/internal/errors.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../lib');
const files = fs.readdirSync(lib, { recursive: true }).filter((f) => f.endsWith('.js'));
const names = new Set([...files.map((f) => f.slice(0, -3)), 'internal/builtins', 'internal/webstreams/adapters', 'readline', 'process']);
const defined = new Set([...fs.readFileSync(path.join(lib, 'internal/errors.js'), 'utf8').matchAll(/\b[ES]\('(ERR_[A-Z0-9_]+)'/g)].map((m) => m[1]));
// Built-ins the library refers to that are still to be written.
const missing = new Set(['readline', 'v8', 'internal/webstreams/adapters']);
const problems = [];
for (const f of files) {
  const src = fs.readFileSync(path.join(lib, f), 'utf8');
  try { new vm.Script(`(function(exports, require, module${f.endsWith('bootstrap.js') ? '' : ', process'}, sys) {${src}\n})`, { filename: f }); } catch (e) { problems.push(`${f}: ${e.stack.split('\n').slice(0, 5).join('\n')}`); }
  for (const [, list] of src.matchAll(/codes: \{([^}]*)\}/g)) for (const c of list.split(',').map((s) => s.trim()).filter(Boolean)) if (!defined.has(c)) problems.push(`${f}: undefined error code ${c}`);
  for (const [, c] of src.matchAll(/codes\.(ERR_\w+)/g)) if (!defined.has(c)) problems.push(`${f}: undefined error code ${c}`);
  for (const [, m] of src.matchAll(/require\('([a-z_/-]+)'\)/g)) if (!names.has(m) && !missing.has(m)) problems.push(`${f}: no module ${m}`);
}
for (const p of problems) console.log(p);
process.exit(problems.length ? 1 : 0);
