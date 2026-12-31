'use strict';
// Entry point of the Node runtime. Compiled as a function of `sys` (see src/node_bind.blood).
//
// Library modules are wrapped as functions of (exports, require, module, process, sys);
// `require` here only finds library modules.

const loaded = { __proto__: null };
const names = new Set(sys.builtinNames());
const process = { __proto__: null };
// (a program may put something else in its place)
const push = Function.prototype.call.bind(Array.prototype.push);

// Modules that the library's image has loaded, but that nothing has asked for since, by name: a program is not to notice that they are there. The first `require` of one
// tells of it and of what it asked for while it loaded, in the same order as if it were loaded only now; a module that took something from another that a program may have
// changed since looks at that again in `module.refresh`. Some sleep besides (src/asleep.blood), so that programs start and collect as if they were not there: these
// are null here until one of them is asked for, and `door` is what `layAsleep` left there.
let untold, asleep = false, door;
/** What the module that is being loaded asks for, while the image is made and until the program begins, which tells of nothing; undefined afterwards. */
let noted;
function wake() {
  door ??= sys.wakeImage();
  const above = noted;
  noted = []; // (what is asked for here tells of nothing)
  try {
    for (const m of door.modules) untold[m.id] = m;
    requireBuiltin('internal/moment').wake(door.holders);
  } catch (err) { for (const m of door.modules) untold[m.id] = null; throw err; } finally { noted = above; } // (a program that has no stack left can ask again)
  asleep = false;
  door = undefined;
}
/** For the image: loads `ids` and gives the door behind which all sleep that were loaded with them. */
function layAsleep(ids, settle) {
  const moment = requireBuiltin('internal/moment'), awake = new Set(Object.keys(untold)), held = moment.count();
  for (const id of ids) requireBuiltin(id);
  settle();
  const modules = Object.values(untold).filter((m) => !awake.has(m.id));
  for (const { id } of modules) untold[id] = null;
  asleep = true;
  return { modules, holders: moment.since(held) };
}
function tell(m) {
  loaded[m.id] = m;
  try {
    push(process.moduleLoadList, `NativeModule ${m.id}`);
    for (let i = 0; i < m.needs.length; i++) requireBuiltin(m.needs[i]);
    m.refresh?.();
  } catch (err) { delete loaded[m.id]; throw err; }
}

function requireBuiltin(id) {
  let m = loaded[id];
  if (m !== undefined) return m.exports;
  if (untold !== undefined) {
    if (noted !== undefined) noted[noted.length] = id;
    if (untold[id] === null) wake();
    m = untold[id];
    if (m !== undefined) { if (noted === undefined) tell(m); return m.exports; }
  }
  const fn = sys.compileBuiltin(id, 'exports, require, module, process, sys');
  if (fn === undefined) throw new Error(`No such built-in module: ${id}`);
  const list = noted === undefined ? loaded : untold, above = noted;
  m = list[id] = { id, exports: {}, loaded: false };
  if (above !== undefined) noted = m.needs = [];
  else if (process.moduleLoadList !== undefined) push(process.moduleLoadList, `NativeModule ${id}`);
  try { fn(m.exports, requireBuiltin, m, process, sys); } catch (err) { delete list[id]; throw err; } finally { noted = above; }
  if (above !== undefined) m.needs = [...new Set(m.needs)];
  m.loaded = true;
  return m.exports;
}
requireBuiltin.names = names;
requireBuiltin.loaded = loaded;
requireBuiltin.layAsleep = layAsleep;
/** For a process that starts with the image, once it is what it would be without: whatever is asked for from now on is told of. */
requireBuiltin.begin = () => { noted = undefined; };
/** For what looks at the whole heap. */
requireBuiltin.wakeAll = () => { if (asleep) wake(); };
loaded['internal/builtins'] = { id: 'internal/builtins', exports: requireBuiltin, loaded: true };

sys.setPrepareStackTrace((...args) => requireBuiltin('internal/callsite').prepare(...args));
{
  // what a program finds, and may replace; the engine itself does this without a call
  const ErrorPrepareStackTrace = { ErrorPrepareStackTrace(error, trace) {
    let head;
    try { head = Error.prototype.toString.call(error); } catch { head = '<error>'; }
    if (process.sourceMapsEnabled) return requireBuiltin('internal/source_map').prepare(head, trace);
    return trace.length === 0 ? head : `${head}\n    at ${trace.join('\n    at ')}`;
  } }.ErrorPrepareStackTrace;
  sys.setDefaultPrepare(ErrorPrepareStackTrace);
  Object.defineProperty(Error, 'prepareStackTrace', { __proto__: null, value: ErrorPrepareStackTrace, writable: true, enumerable: false, configurable: true });
}
// import() may run before anything else needed the ES module loader; loading it replaces these hooks
const viaLoader = (name) => (...args) => requireBuiltin('internal/modules/esm/loader').hooks[name](...args);
sys.setHooks(viaLoader('resolve'), viaLoader('load'), viaLoader('meta'), viaLoader('dynamic'));
const setup = requireBuiltin('internal/process');
setup(process);
requireBuiltin('internal/globals');
if (sys.writeImage()) {
  untold = { __proto__: null };
  noted = [];
  requireBuiltin('internal/image').write();
} else requireBuiltin('internal/main/run_main_module')();
