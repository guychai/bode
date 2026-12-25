'use strict';
// What the rest of the runtime calls when an inspector is there, without having to load it.
module.exports = {
  /** Right before the program's own code begins (--inspect-brk). */
  beforeMain: undefined,
  /** An exception that is about to end the process. */
  uncaught: undefined,
  /** The program listens to SIGUSR1 itself from now on. */
  signalTaken: undefined,
};
