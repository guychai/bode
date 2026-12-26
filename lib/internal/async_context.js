'use strict';
// The current AsyncLocalStorage frame: an immutable Map the engine carries along promise reactions.
// `cell.frame` is what the engine has for it; both sides read and write it there, see src/node_state.blood.
const cell = sys.asyncCell();
const context = () => cell.frame;
const AsyncContextFrame = {
  enabled: true,
  current: context,
  /** Sets the frame and returns the one before. */
  exchange(frame) { const prior = cell.frame; cell.frame = frame; return prior; },
  with(store, data) { const frame = new Map(context()); frame.set(store, data); return frame; },
  without(store) { const current = context(); if (!current?.has(store)) return current; const frame = new Map(current); frame.delete(store); return frame; },
};
module.exports = { AsyncContextFrame, cell };
