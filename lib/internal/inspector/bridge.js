'use strict';
// Talks to the inspectors of other threads. Threads are processes here (internal/worker): each connection is a
// message port of its own, handed over on the control channel. Its socket can be read while the program is paused.
const agent = require('internal/inspector/agent');
const m = require('internal/worker/messaging');
const worker = require('internal/worker');

/** This thread's end of a connection. Messages are text; `ended` is called once, when the other side is gone. */
class Line {
  constructor(port, said, ended) {
    this.port = port; this.said = said; this.ended = ended; this.open = true;
    port.on('message', (text) => { if (this.open) this.said(text); });
    port.on('close', () => this.#over());
    m.setRef(port, false);
    agent.state.sources.add(this);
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
    for (let got; this.open && (got = m.receive(this.port)) !== undefined;) this.said(got[0]);
    if (this.#link?.ended) this.#over();
  }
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
const list = () => [...worker.children.values()];
/** Hears of workers as they come and go; tells of those that are there. Returns what ends that. */
function watchWorkers(watcher) {
  watchers.add(watcher);
  for (const w of list()) watcher.started(w);
  return () => { watchers.delete(watcher); };
}
const starting = new Map(); // worker that has not got its first message -> ports to go with that
function connectToWorker(w, said) {
  const { port1, port2 } = new m.MessageChannel(), line = new Line(port1, said);
  if (starting.has(w)) starting.get(w).push(port2); else worker.toInspector(w.threadId, port2);
  return { dispatch: (text) => line.send(text), disconnect: () => line.close() };
}
/** A worker is about to start: the ports it is to serve from the beginning, and whether it has to wait for a client. */
function workerStarting(w) {
  const ports = [];
  starting.set(w, ports);
  let waits = false;
  try { for (const watcher of [...watchers]) { waits ||= watcher.waits(); watcher.started(w); } } finally { starting.delete(w); }
  require('internal/inspector/node').workerStarted(w);
  return { ports, waits };
}
const workerEnded = (w) => { for (const watcher of [...watchers]) watcher.stopped(w); };

/** For a Session of this worker. */
function connectToMainThread(said) {
  const { port1, port2 } = new m.MessageChannel(), line = new Line(port1, said);
  worker.toInspector(0, port2);
  return { dispatch: (text) => line.send(text), disconnect: () => line.close() };
}

module.exports = { serve, workers: list, watchWorkers, connectToWorker, workerStarting, workerEnded, connectToMainThread };
