// Flags: --js-immutable-arraybuffer
'use strict';
// Addons get the memory of an immutable ArrayBuffer and may write there; it still counts as detachable, though nobody can detach it.
// (napi_detach_arraybuffer is left out: Node ends the process then. bode says napi_detachable_arraybuffer_expected.)
const addon = { ...require('./build/napi.node'), ...require('./build/direct.node') };
const ofViews = ['typedInfo', 'nodeBufferInfo', 'setElement', 'setElementDirectly', 'copy'];
for (const [name, f] of Object.entries(addon)) {
  const u = new Uint8Array(new Uint8Array(8).fill(7).buffer.transferToImmutable());
  let said;
  try { said = f(ofViews.includes(name) ? u : u.buffer); } catch (e) { said = `${e.name}: ${e.message}`; }
  console.log(name, said, u.join(), u.buffer.immutable, u.buffer.detached);
}
