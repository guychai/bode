'use strict';
/** Keeps up to `max` used objects for the next alloc(). */
class FreeList {
  constructor(name, max, ctor) {
    this.name = name;
    this.ctor = ctor;
    this.max = max;
    this.list = [];
  }
  alloc(...args) { return this.list.length > 0 ? this.list.pop() : Reflect.apply(this.ctor, this, args); }
  free(obj) {
    if (this.list.length >= this.max) return false;
    this.list.push(obj);
    return true;
  }
}
module.exports = FreeList;
