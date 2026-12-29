'use strict';
// When the main thread changes its user, groups or their like, all threads of a process change with it, and Node's workers are such threads.
// Workers that are processes have to do it themselves, and before the call of the main thread returns: code that was given up its rights
// for must not find a worker that still has them. So a program that can change them at all (nobody else pays for this) shares a table
// with all its workers, theirs included. In each a small thread (src/node_follow.blood) waits there for a new state and takes it, whatever
// the worker is doing. The main thread first makes sure that each one answers, then changes itself, then waits until all are the same.
// What does not answer is ended, and if it cannot be, the call throws: it never returns while one of them may have kept its rights.
// A worker can also stop answering between the two, as one that is stopped or gets no time at all, and then this process may have no right to end it any more. So
// it takes hold of each before (`Holds`): the system lets a descriptor send a signal with the rights of whoever set it up.
const { load, store, add, compareExchange, notify, wait } = Atomics;

// The table, in words. SEQ is even while a state holds, odd while the main thread is about to change it. src/node_follow.blood reads all but the last lines.
const SEQ = 0, UIDS = 1, GIDS = 4, COUNT = 7, USED = 8, MOVED = 9, LENGTH = 10, CHANGED = 11, IDLE = 12;
// A place for each worker: WHO is its process id, 0 if free, or the negated id of its parent while it has not said a word; ACK is the last state it took.
const PLACES = 16, SIZE = 4, WHO = 0, ACK = 1, BORN = 2, OWNER = 3, kNursery = -1;
const kPlaces = 4096, DIRECTORY = PLACES + kPlaces * SIZE, GROUPS = DIRECTORY + 1024, kGroups = 65536;
const kPatience = 10000; // ms for one of them to answer
const ESRCH = -3, EAGAIN = -11;

let table; // undefined while there are no workers, or nothing to follow
let changed = false; // whether this process ever changed
const ownId = () => sys.ids()[0];
const now = () => sys.hrtime() / 1e6;
const place = (i) => PLACES + i * SIZE;

/** The lines of /proc/self/status that matter: three ids each (real, effective, saved), groups, and whether they can be changed. */
function current() {
  const status = String(sys.readFileText('/proc/self/status')), line = (name) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(status)[1].trim().split(/\s+/);
  const uids = line('Uid').slice(0, 3).map(Number), gids = line('Gid').slice(0, 3).map(Number);
  // CAP_SETGID and CAP_SETUID are bits 6 and 7. Without them one can only go to and fro between the ids that one has.
  const able = (parseInt(line('CapPrm')[0].slice(-2), 16) & 0xc0) !== 0 || new Set(uids).size > 1 || new Set(gids).size > 1;
  return { uids, gids, groups: line('Groups').filter(Boolean).map(Number), able };
}
function publish({ uids, gids, groups }) {
  const words = GROUPS + groups.length;
  if (table.length < words) table.buffer.grow(words * 4);
  table.set(uids, UIDS); table.set(gids, GIDS); table.set(groups, GROUPS);
  store(table, COUNT, groups.length);
}

// ---- who is there

/** Start time of a process, by which it can be told from a later one with the same id; undefined if that is not to be seen, 0 if it has ended. */
function born(pid) {
  const text = sys.readFileText(`/proc/${pid}/stat`);
  if (typeof text === 'number') return undefined;
  const fields = String(text), rest = fields.slice(fields.lastIndexOf(')') + 2).split(' ');
  return /[ZXx]/.test(rest[0]) ? 0 : rest[19] | 0;
}
/** In doubt it lives: nothing is taken for ended that may still have rights. */
function lives(at) {
  const pid = load(table, at + WHO), then = load(table, at + BORN);
  if (sys.kill(pid, 0) === ESRCH) return false;
  const time = born(pid);
  return time === undefined || (time !== 0 && (then === 0 || time === then));
}
/** Takes a free place in the name of `who`: its number, or -1. */
function take(who, owner) {
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < kPlaces; i++) {
      const at = place(i);
      if (load(table, at + WHO) !== 0 || compareExchange(table, at + WHO, 0, who) !== 0) continue;
      store(table, at + ACK, 0); store(table, at + BORN, 0); store(table, at + OWNER, owner);
      for (let used; (used = load(table, USED)) <= i;) compareExchange(table, USED, used, i + 1);
      return i;
    }
    for (let i = 0; i < kPlaces; i++) forgotten(place(i));
  }
  return -1;
}
const free = (at, who) => compareExchange(table, at + WHO, who, 0);
/** Frees the place of a process that has ended, if no parent will do it. */
function forgotten(at) {
  const who = load(table, at + WHO), owner = who < 0 ? -who : load(table, at + OWNER);
  if (owner === kNursery ? !lives(at) : owner !== ownId() && sys.kill(owner, 0) === ESRCH && (who < 0 || !lives(at))) free(at, who);
}

// ---- the parent's side

/**
 * A place for a thread that is about to start, for join() in it: { memory, index }. Undefined if there is nothing to follow, an errno if there is no place.
 * While the main thread changes, nobody starts.
 */
function expect() {
  if (table === undefined) {
    if (process._isWorker) return undefined;
    const state = current();
    if (!state.able) return undefined;
    table = new Int32Array(new SharedArrayBuffer((GROUPS + 64) * 4, { maxByteLength: (GROUPS + kGroups) * 4 }));
    store(table, SEQ, 2); store(table, CHANGED, changed ? 1 : 0);
    publish(state);
  }
  const who = -ownId();
  for (;;) {
    for (let state; ((state = load(table, SEQ)) & 1) === 1;) wait(table, SEQ, state);
    const index = take(who, -who);
    if (index < 0) return EAGAIN;
    if ((load(table, SEQ) & 1) === 0) return { memory: table.buffer, index };
    free(place(index), who);
  }
}
/** Its process id is known, which it may never come to say itself. */
function started(it, pid) { if (it !== undefined && table !== undefined) compareExchange(table, place(it.index) + WHO, -ownId(), pid); }
/** It has ended, or never began. */
function left(it, pid) {
  if (it === undefined || table === undefined) return;
  if (free(place(it.index), pid) !== pid) free(place(it.index), -ownId());
}
/** The last thread has ended. */
function release() {
  if (table === undefined) return;
  sys.shareBuffer(table.buffer, true);
  table = undefined;
}

// ---- the main thread changes

/** For each worker a pair of sockets that ends it when a byte is written, whatever this process may do itself by then. */
class Holds {
  pairs = new Map(); // place -> [the one that has the signal, the one to write to]
  /** False if it cannot have hold of all that live. */
  take() {
    for (let i = 0; i < load(table, USED); i++) {
      const at = place(i), who = load(table, at + WHO);
      if (who <= 0 || load(table, at + OWNER) === kNursery) continue;
      const pair = sys.socketpair();
      if (typeof pair === 'number') return false;
      this.pairs.set(i, pair);
      const err = sys.endWithData(pair[0], who);
      // (what is held is the process and not its number, so it has to be the right one only now)
      if (!lives(at)) this.drop(i); else if (err < 0) return false;
    }
    return true;
  }
  end(i) { return this.pairs.has(i) && sys.write(this.pairs.get(i)[1], new Uint8Array(1), 0, 1, -1) === 1; }
  drop(i) { for (const fd of this.pairs.get(i)) sys.close(fd); this.pairs.delete(i); }
  dropAll() { for (const i of [...this.pairs.keys()]) this.drop(i); }
}
/** Waits until every worker has answered `state`; false if one did not and could not be ended either. */
function everyone(state, holds) {
  for (let i = 0; i < load(table, USED); i++) {
    const at = place(i);
    let until = now() + kPatience, ended = false;
    for (;;) {
      const who = load(table, at + WHO), ack = load(table, at + ACK);
      if (who === 0 || (who > 0 && (ack === state || load(table, at + OWNER) === kNursery))) break;
      if (who > 0) { if (!lives(at)) break; } else { forgotten(at); if (load(table, at + WHO) === 0) break; }
      if (now() > until) {
        if (ended || who < 0 || !(holds?.end(i) || sys.kill(who, 9) >= 0)) return false;
        ended = true; until = now() + kPatience;
      }
      wait(table, at + ACK, ack, 5);
    }
  }
  return true;
}
/** Ends the processes that are kept ready for new threads: they would start them with the rights of before. */
function endNurseries() {
  for (let i = 0; i < load(table, USED); i++) {
    const at = place(i);
    if (load(table, at + OWNER) !== kNursery) continue;
    for (const until = now() + kPatience; load(table, at + WHO) > 0;) {
      if (!lives(at)) { free(at, load(table, at + WHO)); break; }
      sys.kill(load(table, at + WHO), 9);
      if (now() > until) return false;
      wait(table, IDLE, 0, 1);
    }
  }
  return true;
}
function refuse(what) { throw new (require('internal/errors').codes.ERR_OPERATION_FAILED)(what); }
/** Calls `act`, which changes the ids of this process and returns an errno, and brings all workers to the same state. `halt` ends the nursery of this process. */
function change(act, halt) {
  if (!halt(kPatience)) refuse('a worker thread that is starting does not answer, so nothing was changed');
  const before = table && load(table, SEQ), turn = (state) => { store(table, SEQ, state); notify(table, SEQ); };
  const holds = new Holds();
  if (table !== undefined) {
    turn(before + 1);
    if (!everyone(before + 1) || !endNurseries() || !holds.take()) { holds.dropAll(); turn(before + 2); refuse('a worker thread does not answer, so nothing was changed'); }
  }
  const err = act();
  if (err >= 0) changed = true;
  if (table !== undefined) {
    publish(current());
    if (changed) store(table, CHANGED, 1);
    turn(before + 2);
    const all = everyone(before + 2, holds);
    holds.dropAll();
    if (!all) refuse('a worker thread may have kept its former user and groups');
  }
  return err;
}
/** The program of a new process. After a change its path may lead through directories that are closed now; this one does not look at any. */
const program = () => (changed || (table !== undefined && load(table, CHANGED) === 1) ? '/proc/self/exe' : process.execPath);

// ---- the thread's side

/** In a new worker, before it runs anything of the program: from here on it follows. `beside` is the nursery that began with it, if one did. */
function join(it, beside) {
  if (it === undefined) return;
  table = new Int32Array(it.memory);
  const at = place(it.index), pid = ownId();
  // first the nursery: once this process has answered, all that came with it has to be there
  if (beside > 0) { const index = take(beside, kNursery); if (index < 0) sys.exit(1); store(table, place(index) + BORN, born(beside) ?? 0); }
  store(table, at + BORN, born(pid) ?? 0);
  store(table, at + WHO, pid);
  if (!sys.followIds(table, at + ACK)) sys.exit(1);
  while (load(table, at + ACK) === 0) wait(table, at + ACK, 0);
}

// ---- the directory

/** The main thread went elsewhere. Its new directory cannot be looked up by others once it has changed its ids. MOVED is odd while this writes. */
function moved(path) {
  if (table === undefined || process._isWorker) return;
  const bytes = Buffer.from(path);
  add(table, MOVED, 1);
  store(table, LENGTH, bytes.length <= 4096 ? bytes.length : 0);
  if (bytes.length <= 4096) new Uint8Array(table.buffer, DIRECTORY * 4, 4096).set(bytes);
  add(table, MOVED, 1);
}
/** Where it is, if it told. */
function directory() {
  if (table === undefined) return undefined;
  for (;;) {
    const state = load(table, MOVED), bytes = new Uint8Array(table.buffer, DIRECTORY * 4, 4096).slice(0, load(table, LENGTH));
    if ((state & 1) === 0 && load(table, MOVED) === state) return bytes.length > 0 ? bytes : undefined;
  }
}

module.exports = { expect, started, left, release, change, program, join, moved, directory };
