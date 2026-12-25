'use strict';
// cluster.Worker, and the messages the processes of a cluster exchange.
const EventEmitter = require('events');

function Worker(options) {
  if (!(this instanceof Worker)) return new Worker(options);
  Reflect.apply(EventEmitter, this, []);
  if (options === null || typeof options !== 'object') options = {};
  this.exitedAfterDisconnect = undefined;
  this.state = options.state || 'none';
  this.id = options.id | 0;
  if (options.process) {
    this.process = options.process;
    this.process.on('error', (code, signal) => this.emit('error', code, signal));
    this.process.on('message', (message, handle) => this.emit('message', message, handle));
  }
}
Object.setPrototypeOf(Worker.prototype, EventEmitter.prototype);
Object.setPrototypeOf(Worker, EventEmitter);
Worker.prototype.kill = function(...args) { this.destroy(...args); };
Worker.prototype.send = function(...args) { return this.process.send(...args); };
Worker.prototype.isDead = function() { return this.process.exitCode != null || this.process.signalCode != null; };
Worker.prototype.isConnected = function() { return this.process.connected; };

const callbacks = new Map(); // by sequence number, until the other side answers
let seq = 0;
/** Sends a message of the cluster's own; `callback` gets the answer. */
function send(target, message, handle, callback) {
  if (!target.connected) return false;
  if (typeof callback === 'function') callbacks.set(seq, callback);
  return target.send({ cmd: 'NODE_CLUSTER', ...message, seq: seq++ }, handle);
}
/** A listener for 'internalMessage': answers go to their callbacks, the rest to `fn`. */
function receiver(worker, fn) {
  return (message, handle) => {
    if (message.cmd !== 'NODE_CLUSTER') return;
    const answer = message.ack === undefined ? undefined : callbacks.get(message.ack);
    if (answer !== undefined) callbacks.delete(message.ack);
    Reflect.apply(answer ?? fn, worker, [message, handle]);
  };
}
module.exports = { Worker, send, receiver };
