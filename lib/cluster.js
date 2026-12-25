'use strict';
// Only what a process outside a cluster sees; fork() is not implemented yet.
const EventEmitter = require('events');
const cluster = module.exports = new EventEmitter();
Object.assign(cluster, {
  isWorker: false, isMaster: true, isPrimary: true,
  Worker: function Worker() { throw missing(); },
  workers: {}, settings: {}, SCHED_NONE: 1, SCHED_RR: 2, schedulingPolicy: 2,
  setupPrimary() { throw missing(); }, setupMaster() { throw missing(); }, fork() { throw missing(); }, disconnect() { throw missing(); },
});
function missing() { const err = new Error('bode does not implement cluster.fork() yet'); err.code = 'ERR_NOT_IMPLEMENTED'; return err; }
