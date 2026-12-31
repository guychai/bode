'use strict';
// What a heap knows of the machine, the process and the moment. A heap can go on elsewhere: in another process (a startup snapshot, or the library's image in
// the executable), or in another thread, which begins with that image, too. A module that keeps something that is not the same there says here how it is given up and how it is found
// out again:
//
//   forget()       before the heap is written: nothing of this machine, process or moment stays in it
//   renew()        in another process or thread, or in the same one after the heap was written; the options come first, then `process`, then the others as they were loaded
//   build(), end() for snapshots of a program: before its script runs, and after all that it began has ended
const kOptions = 0, kProcess = 1, kOthers = 2;
const holders = [];
/** `rank`: kOptions or kProcess for those two modules. */
function holds(steps, rank = kOthers) {
  let at = holders.length;
  while (at > 0 && holders[at - 1].rank > rank) at--;
  holders.splice(at, 0, { steps, rank });
}
// the list may grow meanwhile: what is loaded in such a step has just looked
function pass(step, value) { for (const { steps } of [...holders]) steps[step]?.(value); }
/** For modules that sleep in the image (internal/bootstrap/realm): how many there are, takes out those since then, and puts them back in the process where they wake. */
const count = () => holders.length, since = (n) => holders.splice(n);
function wake(more) { for (const { steps } of more) steps.renew?.(); holders.push(...more); }

/** While an image is made: the options, with their values, and the variables that modules asked for since the start (internal/image). */
const asked = sys.writeImage() ? { options: new Map(), variables: new Set() } : undefined;

module.exports = { holds, pass, count, since, wake, asked, kOptions, kProcess };
