'use strict';
// The domains that are Node's own: NodeRuntime, NodeTracing, NodeWorker, and Target, which shows workers as
// Chrome's tools expect them. What goes to other threads takes internal/inspector/bridge.
const agent = require('internal/inspector/agent');
const { ProtocolError } = require('internal/inspector/protocol');

const fail = (message, code = -32600) => { throw new ProtocolError(code, message); };

const nodeRuntime = {
  enable() { this.nodeRuntime = true; if (agent.state.waiting) this.notify('NodeRuntime.waitingForDebugger', {}); },
  disable() { this.nodeRuntime = false; },
  notifyWhenWaitingForDisconnect({ enabled }) { this.wantsWaitingForDisconnect = enabled; },
};

const categories = ['node', 'node.async_hooks', 'node.bootstrap', 'node.console', 'node.dns.native', 'node.environment', 'node.fs.async', 'node.fs.sync', 'node.fs_dir.async', 'node.fs_dir.sync', 'node.http',
  'node.net.native', 'node.perf', 'node.perf.timerify', 'node.perf.usertiming', 'node.promises.rejections', 'node.threadpoolwork.async', 'node.threadpoolwork.sync', 'node.vm.script', 'v8'];
const nodeTracing = {
  getCategories: () => ({ categories }),
  start({ traceConfig }) {
    if (!require('internal/worker').state.isMainThread) fail('Tracing properties can only be changed through main thread sessions');
    if (this.stopTracing !== undefined) fail('Call NodeTracing::end to stop tracing before updating the config');
    const { includedCategories } = traceConfig;
    if (!Array.isArray(includedCategories)) fail('Invalid parameters', -32602);
    if (includedCategories.length === 0) fail('At least one category should be enabled');
    const stop = require('internal/trace_writer').tap(includedCategories.map(String));
    this.stopTracing = stop;
    this.disposers.set('NodeTracing', stop);
  },
  stop() {
    if (this.stopTracing === undefined) return;
    this.disposers.delete('NodeTracing');
    for (const value of this.stopTracing()) this.notify('NodeTracing.dataCollected', { value });
    this.stopTracing = undefined;
    this.notify('NodeTracing.tracingComplete', {});
  },
};

// ---- workers: { attach(waits), detach() } for each client that wants to hear of them

const bridge = () => require('internal/inspector/bridge');
const isMain = () => require('internal/worker').state.isMainThread;
/** Begins to talk to a worker for `session`; `tell` gets what it says. */
class Watch {
  attached = new Map(); // session id -> connection
  constructor(session, { waits, began, said, ended }) {
    Object.assign(this, { session, waits, began, said, ended });
    this.stop = bridge().watchWorkers({ waits: () => this.waits, started: (worker, runs) => this.attach(worker, runs), stopped: (worker) => this.detach(worker) });
  }
  attach(worker, runs) {
    const waits = !runs && this.waits;
    const id = `${++this.session.lastWorker}`, connection = bridge().connectToWorker(worker, (text) => this.said(id, text), this.session.isRemote);
    this.attached.set(id, { connection, worker });
    const began = () => { if (this.attached.has(id)) this.began(id, worker, waits); };
    // a Session of the program does not hear of it before `new Worker()` has returned
    if (runs || this.session.isRemote) began(); else queueMicrotask(began);
  }
  detach(worker) { for (const [id, a] of this.attached) if (a.worker === worker) { this.attached.delete(id); a.connection.finish(() => this.ended(id, worker)); } }
  send(id, text) { const a = this.attached.get(id); if (a === undefined) return false; a.connection.dispatch(text); return true; }
  drop(id) { this.attached.get(id)?.connection.disconnect(); return this.attached.delete(id); }
  end() { this.stop(); for (const id of [...this.attached.keys()]) this.drop(id); }
}
const infoOf = (worker) => ({ workerId: `${worker.threadId}`, type: 'worker', title: `[worker ${worker.threadId}]${worker.threadName ? ` ${worker.threadName}` : ''}`, url: worker.inspectorURL });
const nodeWorker = {
  enable({ waitForDebuggerOnStart }) {
    if (this.workers !== undefined) { this.workers.waits = waitForDebuggerOnStart; bridge().updateWait(); return; }
    this.lastWorker ??= 0;
    this.workers = new Watch(this, {
      waits: waitForDebuggerOnStart,
      began: (sessionId, worker, waitingForDebugger) => this.notify('NodeWorker.attachedToWorker', { sessionId, workerInfo: infoOf(worker), waitingForDebugger }),
      said: (sessionId, message) => this.notify('NodeWorker.receivedMessageFromWorker', { sessionId, message }),
      ended: (sessionId) => this.notify('NodeWorker.detachedFromWorker', { sessionId }),
    });
    this.disposers.set('NodeWorker', () => { this.workers.end(); this.workers = undefined; });
  },
  disable() { this.disposers.get('NodeWorker')?.(); this.disposers.delete('NodeWorker'); },
  sendMessageToWorker({ message, sessionId }) { this.workers?.send(sessionId, message); },
  detach({ sessionId }) { if (this.workers?.drop(sessionId)) this.notify('NodeWorker.detachedFromWorker', { sessionId }); },
};

const targetInfo = (worker, attached) => ({ targetId: `${worker.threadId}`, type: 'node_worker', title: infoOf(worker).title, url: worker.inspectorURL, attached, canAccessOpener: true });
const target = {
  getTargets() {
    const attached = new Set([...this.targets?.attached.values() ?? []].map((a) => a.worker));
    return { targetInfos: bridge().workers().map((w) => targetInfo(w, attached.has(w))) };
  },
  setAutoAttach({ autoAttach, waitForDebuggerOnStart }) {
    this.autoAttach = autoAttach;
    if (!autoAttach || !isMain()) { this.disposers.get('Target')?.(); this.disposers.delete('Target'); return; }
    if (this.targets !== undefined) { this.targets.waits = waitForDebuggerOnStart; bridge().updateWait(); return; }
    this.lastWorker ??= 0;
    this.targets = new Watch(this, {
      waits: waitForDebuggerOnStart,
      began: (sessionId, worker, waitingForDebugger) => this.notify('Target.attachedToTarget', { sessionId, targetInfo: targetInfo(worker, false), waitingForDebugger }),
      said: (sessionId, message) => { this.send(JSON.stringify({ ...JSON.parse(message), sessionId })); },
      ended() {}, // Node says nothing then
    });
    this.disposers.set('Target', () => { this.targets.end(); this.targets = undefined; });
  },
};
/** With --experimental-worker-inspection clients hear of each worker. */
function workerStarted(worker) { for (const s of agent.sessions) if (s.isRemote) s.notify('Target.targetCreated', { targetInfo: targetInfo(worker, false) }); }
/** A message for the session of a worker. */
function forward(session, sessionId, { sessionId: _, ...message }) { return session.targets?.send(sessionId, JSON.stringify(message)) === true; }

module.exports = { nodeRuntime, nodeTracing, nodeWorker, target, forward, workerStarted };
