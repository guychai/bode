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
  /** The same for code that goes on with this frame after it returned: an async generator may be a part of the loop that wants its values then. */
  enter(frame) { sys.contextChanges(); cell.frame = frame; },
  with(store, data) {
    const now = context(), frame = now === undefined || (now.size === 1 && now.has(store)) ? new Map() : new Map(now);
    frame.set(store, data);
    return frame;
  },
  without(store) { const current = context(); if (!current?.has(store)) return current; const frame = new Map(current); frame.delete(store); return frame; },
};
module.exports = { AsyncContextFrame, cell };
