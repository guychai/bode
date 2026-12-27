'use strict';
/**
 * What the event loop has still to do, in the order it came. A chain of entries instead of a list, as a program may put a setter on an index
 * of `Array.prototype`, or make it read-only: `push` on an empty list meets that, and the loop must not.
 */
class Queue {
  constructor() { this.first = this.last = null; }
  get waiting() { return this.first !== null; }
  add(item, args) {
    const entry = { item, args, next: null };
    if (this.last === null) this.first = entry; else this.last.next = entry;
    this.last = entry;
  }
  /** Empties the queue. Returns its first entry, which leads to the others by `next`, or null. */
  take() {
    const { first } = this;
    this.first = this.last = null;
    return first;
  }
  /** Moves what waits in another queue to the end of this one. */
  addAll(other) {
    if (other.first === null) return;
    if (this.last === null) this.first = other.first; else this.last.next = other.first;
    this.last = other.last;
    other.first = other.last = null;
  }
}
module.exports = { Queue };
