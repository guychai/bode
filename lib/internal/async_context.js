'use strict';
// The current AsyncLocalStorage frame: an immutable Map swapped around callbacks.
let current;
const AsyncContextFrame = {
  current: () => current,
  exchange(frame) { const prior = current; current = frame; return prior; },
  with(store, data) { const frame = new Map(current); frame.set(store, data); return frame; },
  without(store) { if (!current?.has(store)) return current; const frame = new Map(current); frame.delete(store); return frame; },
};
module.exports = { AsyncContextFrame };
