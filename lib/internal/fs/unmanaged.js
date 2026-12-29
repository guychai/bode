'use strict';
// Descriptors that a program has as plain numbers, from fs.open() and the like. A worker keeps account of its own: what is left of them is closed when it
// ends, unless it was started with `trackUnmanagedFds: false`. Any thread may close those of another one, as in Node.
const kManaged = { __proto__: null }; // says that a FileHandle has the descriptor

const state = { inWorker: false, open: null };
/** In a worker, before anything of the program runs. */
function begin(track) { state.inWorker = true; state.open = track ? new Set() : null; }

function opened(fd) {
  if (!state.inWorker) return fd;
  const { open } = state;
  if (open === null) sys.ownFd(fd, false);
  else if (open.has(fd)) process.emitWarning(`File descriptor ${fd} opened in unmanaged mode twice`);
  else open.add(fd);
  return fd;
}
function closing(fd) {
  // (those of virtual file systems are above all others)
  if (fd >= 0x40000000) return;
  sys.ownFd(fd, true);
  if (state.open !== null && !state.open.delete(fd)) process.emitWarning(`File descriptor ${fd} closed but not opened in unmanaged mode`);
}
/** A FileHandle has it from now on. */
const managed = (fd) => { state.open?.delete(fd); if (state.inWorker) sys.ownFd(fd, true); return fd; };

module.exports = { kManaged, begin, opened, closing, managed, state };
