'use strict';
// The current AsyncLocalStorage frame: an immutable Map the engine carries along promise reactions.
const context = sys.asyncContext;
const AsyncContextFrame = {
  enabled: true,
  current: context, // without an argument
  exchange: context, // with the new frame; returns the one before
  with(store, data) { const frame = new Map(context()); frame.set(store, data); return frame; },
  without(store) { const current = context(); if (!current?.has(store)) return current; const frame = new Map(current); frame.delete(store); return frame; },
};
module.exports = { AsyncContextFrame };
