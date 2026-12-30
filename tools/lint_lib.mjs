#!/usr/bin/env node
// Quick checks on lib/: every file parses, every internal require exists, and every error code
// used is defined in lib/internal/errors.js. With Node's tests fetched, which bring a parser, also that every name
// that is used is declared somewhere in the file, or global.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../lib');
const files = fs.readdirSync(lib, { recursive: true }).filter((f) => f.endsWith('.js'));
const names = new Set([...files.map((f) => f.slice(0, -3)), 'internal/builtins', 'readline', 'process']);
const defined = new Set([...fs.readFileSync(path.join(lib, 'internal/errors.js'), 'utf8').matchAll(/\b[ES]\('(ERR_[A-Z0-9_]+)'/g)].map((m) => m[1]));
// Built-ins the library refers to that are still to be written.
const missing = new Set(['v8']);
const problems = [];
const acornFile = path.join(lib, '../third_party/node/deps/acorn/acorn/dist/acorn.js');
const acorn = fs.existsSync(acornFile) ? createRequire(import.meta.url)(acornFile) : null;
const globals = new Set([...Object.getOwnPropertyNames(globalThis), 'exports', 'require', 'module', 'process', 'sys', 'arguments', 'undefined', 'Temporal', 'Iterator']);

/** What runs in contexts of node:vm too (internal/context_library.js), where there are the names of JavaScript only. */
const inContexts = (f) => /^internal\/(?:wasm|intl\/\w+)\.js$/.test(f);
const ofLanguage = new Set([...vm.runInNewContext('Object.getOwnPropertyNames(globalThis)'), 'exports', 'require', 'module', 'process', 'sys', 'arguments', 'undefined', 'Temporal']);

/** Names that are used in `src` and declared nowhere in it. Scopes are not looked at. */
function undeclared(src, globals) {
  const declared = new Set(), used = new Set();
  const pattern = (p) => {
    if (!p) return;
    if (p.type === 'Identifier') declared.add(p.name);
    else if (p.type === 'ObjectPattern') p.properties.forEach((x) => { pattern(x.value ?? x.argument); if (x.computed) visit(x.key); });
    else if (p.type === 'ArrayPattern') p.elements.forEach(pattern);
    else if (p.type === 'RestElement') pattern(p.argument);
    else if (p.type === 'AssignmentPattern') { pattern(p.left); visit(p.right); }
  };
  const visit = (n) => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (n === null || typeof n !== 'object' || typeof n.type !== 'string') return;
    switch (n.type) {
      case 'Identifier': used.add(n.name); return;
      case 'MemberExpression': visit(n.object); if (n.computed) visit(n.property); return;
      case 'Property': case 'MethodDefinition': case 'PropertyDefinition': if (n.computed) visit(n.key); visit(n.value); return;
      case 'LabeledStatement': visit(n.body); return;
      case 'BreakStatement': case 'ContinueStatement': case 'MetaProperty': return;
      case 'VariableDeclarator': pattern(n.id); visit(n.init); return;
      case 'CatchClause': pattern(n.param); visit(n.body); return;
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression': pattern(n.id); n.params.forEach(pattern); visit(n.body); return;
      case 'ClassDeclaration': case 'ClassExpression': pattern(n.id); visit(n.superClass); visit(n.body); return;
      case 'UnaryExpression': if (n.operator === 'typeof' && n.argument.type === 'Identifier') return;
    }
    for (const key in n) if (key !== 'type') visit(n[key]);
  };
  visit(acorn.parse(src, { ecmaVersion: 'latest', allowReturnOutsideFunction: true, allowSuperOutsideMethod: true }).body);
  return [...used].filter((name) => !declared.has(name) && !globals.has(name));
}
/** Declared functions that get another value: the engine takes those of the library for constants (Compiler.is_fixed). */
function reassigned(src) {
  const functions = new Set(), others = new Set(), set = new Set();
  const names = (p, to) => {
    if (!p) return;
    if (p.type === 'Identifier') to.add(p.name);
    else if (p.type === 'ObjectPattern') p.properties.forEach((x) => names(x.value ?? x.argument, to));
    else if (p.type === 'ArrayPattern') p.elements.forEach((x) => names(x, to));
    else if (p.type === 'RestElement') names(p.argument, to);
    else if (p.type === 'AssignmentPattern') names(p.left, to);
  };
  const visit = (n) => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (n === null || typeof n !== 'object' || typeof n.type !== 'string') return;
    if (n.type === 'FunctionDeclaration') functions.add(n.id.name);
    else if (n.type === 'VariableDeclarator') names(n.id, others);
    else if (n.type === 'AssignmentExpression') names(n.left, set);
    else if (n.type === 'UpdateExpression') names(n.argument, set);
    else if (n.type === 'ForInStatement' || n.type === 'ForOfStatement') names(n.left, set);
    if (n.params) names({ type: 'ArrayPattern', elements: n.params }, others);
    for (const key in n) if (key !== 'type') visit(n[key]);
  };
  visit(acorn.parse(src, { ecmaVersion: 'latest', allowReturnOutsideFunction: true, allowSuperOutsideMethod: true }).body);
  // (a variable of the same name in another function is fine)
  return [...functions].filter((name) => set.has(name) && !others.has(name));
}
for (const f of files) {
  const src = fs.readFileSync(path.join(lib, f), 'utf8');
  try { new vm.Script(`(function(exports, require, module${f.endsWith('bootstrap/realm.js') ? '' : ', process'}, sys) {${src}\n})`, { filename: f }); } catch (e) { problems.push(`${f}: ${e.stack.split('\n').slice(0, 5).join('\n')}`); }
  if (acorn) { try { for (const name of reassigned(src)) problems.push(`${f}: function ${name} gets another value`); } catch { /* told below */ } }
  if (acorn) { try { for (const name of undeclared(src, inContexts(f) ? ofLanguage : globals)) if (!(f === 'internal/shadow_realm.js' ? ['main'] : f === 'internal/context_library.js' ? ['main', 'compile', 'makeSys'] : []).includes(name)) problems.push(`${f}: ${name} is not declared`); } catch (e) { problems.push(`${f}: ${e.message}`); } }
  for (const [, list] of src.matchAll(/codes: \{([^}]*)\}/g)) for (const c of list.split(',').map((s) => s.trim()).filter(Boolean)) if (!defined.has(c)) problems.push(`${f}: undefined error code ${c}`);
  for (const [, c] of src.matchAll(/codes\.(ERR_\w+)/g)) if (!defined.has(c)) problems.push(`${f}: undefined error code ${c}`);
  for (const [, m] of src.matchAll(/require\('([a-z_/-]+)'\)/g)) if (!names.has(m) && !missing.has(m)) problems.push(`${f}: no module ${m}`);
}
for (const p of problems) console.log(p);
process.exit(problems.length ? 1 : 0);
