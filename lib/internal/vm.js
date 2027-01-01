'use strict';
// Contexts, scripts and import() callbacks shared by `vm`, its module classes and the loader.
const { codes: { ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING, ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG } } = require('internal/errors');
const { validateFunction } = require('internal/validators');
const { getOption } = require('internal/options');

const USE_MAIN_CONTEXT_DEFAULT_LOADER = Symbol('vm_dynamic_import_main_context_default');
const DONT_CONTEXTIFY = Symbol('vm_context_no_contextify');

/** Context object -> { realm }. The realm lives as long as the entry or its functions. */
const contexts = new WeakMap();
const isContext = (object) => contexts.has(object);
const realmOf = (object) => (object === undefined || object === null ? undefined : contexts.get(object)?.realm);

function makeContext(object, allowStrings, ownJobs, key, allowWasm = true, name = '', origin = '') {
  const vanilla = object === DONT_CONTEXTIFY;
  // (not by a pattern: programs may have changed the iterators of arrays)
  const made = sys.newRealm(vanilla ? undefined : object, allowStrings, ownJobs, key, (g, start, compile) => require('internal/realm').installContext(g, start, compile, allowWasm));
  return adopt(vanilla ? made[1] : object, made[1], made[0], name, origin);
}
/** Makes a realm known as a context. */
function adopt(context, global, realm, name, origin) {
  contexts.set(context, { realm });
  const entry = { id: nextId++, name, origin, context: new WeakRef(context), global: new WeakRef(global) };
  live.push(entry);
  if (live.length > most) most = Math.max(64, liveEntries().length * 2);
  if (listener !== undefined) listener(entry);
  return context;
}

/** The contexts that still exist, for measureMemory() and the inspector, which gives the main one the number 1. */
let live = [], nextId = 2, listener, most = 64;
function liveEntries() { live = live.filter(({ context }) => context.deref() !== undefined); return live; }
const liveContexts = () => liveEntries().length;
/** The inspector wants to hear of contexts, and of the ends of those. */
function onContext(created, collected) {
  const registry = new FinalizationRegistry(collected);
  for (const { id, context } of liveEntries()) registry.register(context.deref(), id);
  listener = (entry) => { registry.register(entry.context.deref(), entry.id); created(entry); };
}

// ---- import() in vm code: scripts and modules have referrers "vm:N" that lead to a callback

// By referrer key, { callback, referrer, meta }, or a WeakRef to it for modules. The engine has them: an entry lives as long as
// code or a context with that key, so that scripts, functions and contexts that are not used any more can go.
let nextKey = 0;
function dynamicImportKey(callback, filename) {
  if (callback === USE_MAIN_CONTEXT_DEFAULT_LOADER) {
    require('internal/util').emitExperimentalWarning('vm.USE_MAIN_CONTEXT_DEFAULT_LOADER');
    return /^(\/|file:|data:)/.test(filename) ? filename : `${process.cwd()}/noop`;
  }
  if (callback === undefined) return 'vm:none';
  validateFunction(callback, 'options.importModuleDynamically');
  return getOption('--experimental-vm-modules') ? `vm:${++nextKey}` : 'vm:flag';
}
const setCallbacks = (key, entry) => sys.setImportEntry(key, entry);
const callbacksOf = (key) => { const entry = sys.importEntry(key); return entry instanceof WeakRef ? entry.deref() : entry; };

async function dynamicImport(key, specifier, attributes, phase) {
  if (key === 'vm:flag') throw new ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG();
  const entry = callbacksOf(key);
  if (entry?.callback === undefined) throw new ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING();
  const m = await entry.callback.call(undefined, specifier, entry.referrer, attributes, ['evaluation', 'defer', 'source'][phase]);
  return require('internal/vm_module').namespaceOf(m, phase === 2);
}
function importMeta(key, object) {
  const entry = callbacksOf(key);
  if (entry?.meta) entry.meta.call(undefined, object, entry.referrer);
}

module.exports = {
  liveContexts, liveEntries, onContext,
  USE_MAIN_CONTEXT_DEFAULT_LOADER, DONT_CONTEXTIFY, contexts, isContext, realmOf, makeContext, adopt, dynamicImportKey, setCallbacks, dynamicImport, importMeta,
};
