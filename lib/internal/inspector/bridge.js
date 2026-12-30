'use strict';
// Talks to the inspectors of other threads. Each connection is a
// message port of its own, handed over on the control channel. Its socket can be read while the program is paused.
const agent = require('internal/inspector/agent');
const m = require('internal/worker/messaging');
const worker = require('internal/worker');
const loop = require('internal/loop');

/** This thread's end of a connection. Messages are text; `ended` is called once, when the other side is gone. */
class Line {
  constructor(port, said, ended, later = false) {
    this.port = port; this.ended = ended; this.open = true;
    // a Session of the program hears of things in a microtask, never in the middle of other code
    this.isClient = later;
    this.said = (text) => { loop.nudge(); if (later) queueMicrotask(() => said(text)); else said(text); };
    m.listenTo(port, (text, letGo) => this.#hear(text, letGo));
    port.on('close', () => this.#over());
    m.setRef(port, false);
    agent.state.sources.add(this);
    agent.listenWhileRunning();
  }
  /** Takes a message that is on hold: no other one is looked for between its leaving the queue and its place among the microtasks. */
  #hear(text, letGo) {
    if (!this.isClient) letGo(); // what it asks for may take long
    if (this.open) this.said(text);
    if (this.isClient) letGo();
  }
  #over() {
    if (!this.open) return;
    this.open = false;
    agent.state.sources.delete(this);
    this.ended?.();
  }
  get #link() { return m.endOf(this.port)?.link; }
  fds() { const link = this.#link; return link === undefined || link.fd < 0 ? [] : [[link.fd, link.output.length > 0 ? 5 : 1]]; }
  ready(fd, events) {
    if (events & 4) this.#link?.flush();
    m.endOf(this.port)?.pull();
    this.drain();
    if (this.#link?.ended) this.#over();
  }
  /** Handles what has already arrived. */
  drain() {
    while (this.open) {
      const letGo = m.hold(), got = m.receive(this.port);
      if (got === undefined) { letGo(); return; }
      this.#hear(got[0], letGo);
    }
  }
  /** The other thread has ended: calls `then` after its last messages, which may still wait here. */
  finish(then) { this.drain(); if (this.isClient) queueMicrotask(then); else then(); }
  send(text) { if (this.open) this.port.postMessage(text); }
  close() {
    if (!this.open) return;
    this.open = false;
    agent.state.sources.delete(this);
    this.#link?.flushNow(500);
    m.closePort(this.port);
  }
}

/** Another thread is a client of this one. */
function serve(port) {
  const line = new Line(port, (text) => session.dispatch(text), () => session.end());
  const session = new agent.InspectorSession((text) => line.send(text), { isRemote: true });
  session.disposers.set('line', () => line.close());
  require('internal/inspector/server').watchExit();
}

// ---- the workers of this thread

const watchers = new Set();
const starting = new Map(); // worker that has not got its first message -> ports to go with that
const list = () => [...worker.children.values(), ...worker.nested.values()];
const updateWait = () => worker.setNestedWait([...watchers].some((w) => w.waits()));
/** Hears of workers as they come and go; tells of those that are there. Returns what ends that. */
function watchWorkers(watcher) {
  watchers.add(watcher);
  updateWait();
  for (const w of list()) watcher.started(w, true);
  return () => { watchers.delete(watcher); updateWait(); };
}
function connectToWorker(w, said, isRemote) {
  const { port1, port2 } = new m.MessageChannel(), line = new Line(port1, said, undefined, !isRemote);
  if (starting.has(w)) starting.get(w).push(port2); else worker.toInspector(w.threadId, port2);
  return { dispatch: (text) => line.send(text), disconnect: () => line.close(), finish: (then) => line.finish(then) };
}
/** A worker is about to start: the ports it is to serve from the beginning, and whether it has to wait for a client.
 * Clients are not heard until workerReady(), when the worker can be reached. */
function workerStarting(w) {
  agent.deafen(true);
  const ports = [];
  require('internal/inspector/node').workerStarted(w);
  starting.set(w, ports);
  let waits = false;
  try { for (const watcher of [...watchers]) { waits ||= watcher.waits(); watcher.started(w); } } finally { starting.delete(w); }
  return { ports, waits };
}
const workerReady = () => agent.deafen(false);
/** A worker made by another one. */
function workerFound(w) { require('internal/inspector/node').workerStarted(w); for (const watcher of [...watchers]) watcher.started(w); }
const workerEnded = (w) => { for (const watcher of [...watchers]) watcher.stopped(w); };

/** For a Session of this worker. */
function connectToMainThread(said) {
  const { port1, port2 } = new m.MessageChannel(), line = new Line(port1, said, undefined, true);
  worker.toInspector(0, port2);
  return { dispatch: (text) => line.send(text), disconnect: () => line.close() };
}

module.exports = { serve, workers: list, watchWorkers, connectToWorker, workerStarting, workerReady, workerFound, workerEnded, updateWait, connectToMainThread };
