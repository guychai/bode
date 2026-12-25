'use strict';
// node:cluster in the process that starts the workers.
const EventEmitter = require('events');
const path = require('path');
const assert = require('assert');
const { fork } = require('child_process');
const { codes: { ERR_SOCKET_BAD_PORT } } = require('internal/errors');
const { Worker, send, receiver } = require('internal/cluster/worker');

const SCHED_NONE = 1, SCHED_RR = 2;
const cluster = module.exports = new EventEmitter();
const handles = new Map(); // by address: Shared or Distributor
const drained = new EventEmitter();
const policy = process.env.NODE_CLUSTER_SCHED_POLICY;
Object.assign(cluster, {
  isWorker: false, isMaster: true, isPrimary: true, Worker, workers: {}, settings: {}, SCHED_NONE, SCHED_RR,
  schedulingPolicy: policy === 'none' ? SCHED_NONE : SCHED_RR,
});
let ids = 0, frozen; // the policy in use since the first setup

cluster.setupPrimary = function(options) {
  const settings = cluster.settings = { args: process.argv.slice(2), exec: process.argv[1], execArgv: process.execArgv, silent: false, ...cluster.settings, ...options };
  if (frozen === undefined) {
    frozen = cluster.schedulingPolicy;
    assert(frozen === SCHED_NONE || frozen === SCHED_RR, `Bad cluster.schedulingPolicy: ${frozen}`);
  }
  process.nextTick(() => { cluster.emit('setup', settings); });
};
cluster.setupMaster = cluster.setupPrimary;

let nextInspectPort;
/** --inspect in the primary gives each worker a port of its own. */
function inspectArgs(execArgv) {
  const { settings } = cluster;
  if (settings.inspectPort === null) throw new ERR_SOCKET_BAD_PORT('Port', null, true);
  if (!execArgv.some((a) => /^--inspect(?:-brk|-wait)?(?:=.*)?$/.test(a))) return [];
  let port = settings.inspectPort;
  if (typeof port === 'function') port = port();
  else if (port === undefined) { nextInspectPort ??= process.debugPort; if (++nextInspectPort > 65535) nextInspectPort = 1024; port = nextInspectPort; }
  require('internal/validators').validatePort(port);
  return [`--inspect-port=${port}`];
}

cluster.fork = function(env) {
  cluster.setupPrimary();
  const id = ++ids;
  const { exec, args, cwd, serialization, silent, windowsHide, stdio, gid, uid, execArgv } = cluster.settings;
  const child = fork(exec, args, { cwd, env: { ...process.env, ...env, NODE_UNIQUE_ID: `${id}` }, serialization, silent, windowsHide, execArgv: [...execArgv, ...inspectArgs(execArgv)], stdio, gid, uid });
  const worker = new Worker({ id, process: child });
  worker.on('message', function(message, handle) { cluster.emit('message', this, message, handle); });
  child.once('exit', (exitCode, signalCode) => {
    // Until it has disconnected as well, the worker can still be looked up.
    if (!worker.isConnected()) { dropHandles(worker); remove(worker); }
    worker.exitedAfterDisconnect = Boolean(worker.exitedAfterDisconnect);
    worker.state = 'dead';
    worker.emit('exit', exitCode, signalCode);
    cluster.emit('exit', worker, exitCode, signalCode);
  });
  child.once('disconnect', () => {
    dropHandles(worker);
    if (worker.isDead()) remove(worker);
    worker.exitedAfterDisconnect = Boolean(worker.exitedAfterDisconnect);
    worker.state = 'disconnected';
    worker.emit('disconnect');
    cluster.emit('disconnect', worker);
  });
  child.on('internalMessage', receiver(worker, (message) => { if (Object.hasOwn(requests, message.act)) requests[message.act](worker, message); }));
  process.nextTick(() => { cluster.emit('fork', worker); });
  cluster.workers[id] = worker;
  return worker;
};
function remove(worker) {
  delete cluster.workers[worker.id];
  if (Object.keys(cluster.workers).length > 0) return;
  assert(handles.size === 0, 'Resource leak detected.');
  drained.emit('disconnect');
}
function dropHandles(worker) { for (const [key, handle] of handles) if (handle.remove(worker)) handles.delete(key); }

cluster.disconnect = function(callback) {
  const workers = Object.values(cluster.workers);
  if (workers.length === 0) process.nextTick(() => drained.emit('disconnect'));
  else for (const worker of workers) if (worker.isConnected()) worker.disconnect();
  if (typeof callback === 'function') drained.once('disconnect', callback);
};

/** What workers ask for, by `act`. */
const requests = {
  online(worker) { worker.state = 'online'; worker.emit('online'); cluster.emit('online', worker); },
  exitedAfterDisconnect(worker, message) { worker.exitedAfterDisconnect = true; send(worker.process, { ack: message.seq }); },
  listening(worker, { addressType, address, port, fd }) {
    const info = { addressType, address, port, fd };
    worker.state = 'listening';
    worker.emit('listening', info);
    cluster.emit('listening', worker, info);
  },
  close(worker, { key }) { if (handles.get(key)?.remove(worker)) handles.delete(key); },
  queryServer(worker, message) {
    if (worker.exitedAfterDisconnect) return; // it is about to close
    const { addressType, port, fd } = message;
    const key = `${message.address}:${port}:${addressType}:${fd}${port === 0 ? `:${message.index}` : ''}`;
    const known = handles.get(key);
    let handle = known && !known.has(worker) ? known : undefined;
    if (handle === undefined) {
      let { address } = message;
      if (port < 0 && typeof address === 'string') {
        // Local socket paths have a short limit.
        address = path.relative(process.cwd(), address);
        if (message.address.length < address.length) ({ address } = message);
      }
      handle = new (frozen !== SCHED_RR || addressType === 'udp4' || addressType === 'udp6' ? Shared : Distributor)(key, address, message);
      if (!known) handles.set(key, handle);
    }
    handle.data ||= message.data;
    handle.add(worker, (errno, reply, native) => {
      if (!errno) handles.set(key, handle);
      const { data } = handles.get(key);
      if (!known && errno) handles.delete(key);
      send(worker.process, { errno, key, ack: message.seq, data, ...reply }, native);
    });
  },
};

Worker.prototype.disconnect = function() {
  this.exitedAfterDisconnect = true;
  send(this.process, { act: 'disconnect' });
  dropHandles(this);
  remove(this);
  return this;
};
Worker.prototype.destroy = function(signal) { this.process.kill(signal || 'SIGTERM'); };

/** A listening (or UDP) socket that all workers get. */
class Shared {
  constructor(key, address, { port, addressType, fd, flags }) {
    this.workers = new Set();
    const udp = addressType === 'udp4' || addressType === 'udp6';
    const r = udp ? require('internal/dgram')._createSocketHandle(address, port, addressType, fd, flags) : require('net')._createServerHandle(address, port, addressType, fd, flags);
    this.errno = typeof r === 'number' ? r : 0;
    this.handle = typeof r === 'number' ? null : r;
  }
  has(worker) { return this.workers.has(worker.id); }
  add(worker, reply) { this.workers.add(worker.id); reply(this.errno, null, this.handle); }
  remove(worker) {
    if (!this.workers.delete(worker.id) || this.workers.size > 0) return false;
    this.handle?.close();
    this.handle = null;
    return true;
  }
}

/** Accepts connections here and deals them out to workers that are free. */
class Distributor {
  constructor(key, address, { port, fd, flags, backlog, readableAll, writableAll }) {
    this.key = key; this.all = new Map(); this.free = new Map(); this.waiting = []; this.handle = null;
    const server = this.server = require('net').createServer(() => { assert.fail('connection in the primary'); });
    if (fd >= 0) server.listen({ fd, backlog });
    else if (port >= 0) server.listen({ port, host: address, ipv6Only: Boolean(flags?.ipv6Only), backlog });
    else server.listen({ path: address, backlog, readableAll, writableAll });
    server.once('listening', () => {
      this.handle = server._handle;
      this.handle.onconnection = (err, connection) => { if (!err) this.distribute(connection); };
      server._handle = null;
      this.path = server._pipeName;
      this.server = null;
    });
  }
  has(worker) { return this.all.has(worker.id); }
  add(worker, reply) {
    this.all.set(worker.id, worker);
    const done = () => {
      const sockname = this.path === undefined ? this.handle.getsockname() : undefined;
      reply(null, sockname === undefined ? null : { sockname }, null);
      this.handoff(worker);
    };
    if (this.server === null) { done(); return; }
    this.server.once('listening', done);
    this.server.once('error', (err) => { reply(err.errno, null); });
  }
  remove(worker) {
    if (!this.all.delete(worker.id)) return false;
    this.free.delete(worker.id);
    if (this.all.size > 0) return false;
    for (const connection of this.waiting) connection.close();
    this.waiting = [];
    this.handle?.close();
    if (this.path !== undefined && this.path[0] !== '\0') sys.pathop(2, this.path);
    this.handle = null;
    return true;
  }
  distribute(connection) {
    this.waiting.push(connection);
    for (const [id, worker] of this.free) { this.free.delete(id); this.handoff(worker); break; }
  }
  handoff(worker) {
    if (!this.all.has(worker.id)) return; // it closes, or has closed, the server
    const connection = this.waiting.shift();
    if (connection === undefined) { this.free.set(worker.id, worker); return; }
    send(worker.process, { act: 'newconn', key: this.key }, connection, (reply) => {
      if (reply.accepted) connection.close(); else this.distribute(connection); // elsewhere, then
      this.handoff(worker);
    });
  }
}
