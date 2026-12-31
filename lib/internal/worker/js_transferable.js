'use strict';
// How a class instance crosses between threads: it is marked as cloneable or transferable and
// answers to these methods. `deserializeInfo` ("module:export") names the class that receives it.
const kClone = Symbol('messaging_clone_symbol'), kDeserialize = Symbol('messaging_deserialize_symbol');
const kTransfer = Symbol('messaging_transfer_symbol'), kTransferList = Symbol('messaging_transfer_list_symbol');
const TRANSFERABLE = 1, CLONEABLE = 2;
const modes = new WeakMap(), untransferable = new WeakSet();
function markTransferMode(obj, cloneable, transferable) {
  if ((typeof obj !== 'object' && typeof obj !== 'function') || obj === null) return;
  modes.set(obj, (cloneable ? CLONEABLE : 0) | (transferable ? TRANSFERABLE : 0));
}
/** The same for all objects of a class, of which `test` tells one: for those that are made often, instead of marking each. */
const classes = [];
function markClass(test, transferable = false) { classes.push({ test, mode: transferable ? TRANSFERABLE : 0 }); }
function modeOf(obj) {
  const mode = modes.get(obj);
  if (mode !== undefined || (typeof obj !== 'object' && typeof obj !== 'function') || obj === null) return mode;
  for (let i = 0; i < classes.length; i++) if (classes[i].test(obj)) return classes[i].mode;
  return undefined;
}
/** Neither messages nor transfer() may take it away (detach) from who uses it. */
function markAsUntransferable(obj) {
  if ((typeof obj !== 'object' && typeof obj !== 'function') || obj === null) return;
  untransferable.add(obj);
  sys.lockBuffer(obj);
}
module.exports = {
  uncloneable: { any: false }, // whether an object of a user's was marked so
  opaque: new WeakSet(), // objects of Intl, which are those of a class built in, though their data is kept elsewhere
  markAsUntransferable,
  markTransferMode, markClass, modeOf, untransferable, TRANSFERABLE, CLONEABLE, kClone, kDeserialize, kTransfer, kTransferList,
  structuredClone: (...args) => require('internal/structured_clone').structuredClone(...args),
};
