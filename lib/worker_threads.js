'use strict';
const m = require('internal/worker/messaging');
const { uncloneable, untransferable, markTransferMode, markAsUntransferable } = require('internal/worker/js_transferable');
const { SHARE_ENV, getEnvironmentData, setEnvironmentData, Worker, settledState } = require('internal/worker');
const state = settledState();

module.exports = {
  isInternalThread: state.isLoader === true, isMainThread: state.isMainThread, MessagePort: m.MessagePort, MessageChannel: m.MessageChannel,
  /** Has no effect on what already is in a message. */
  markAsUncloneable(value) {
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null || ArrayBuffer.isView(value) || /ArrayBuffer$/.test(sys.kindOf(value))) return;
    uncloneable.any = true;
    markTransferMode(value, false, false);
  },
  markAsUntransferable,
  isMarkedAsUntransferable: (obj) => ((typeof obj === 'object' && obj !== null) || typeof obj === 'function') && untransferable.has(obj),
  moveMessagePortToContext: m.moveMessagePortToContext, receiveMessageOnPort: m.receiveMessageOnPort, resourceLimits: state.resourceLimits,
  postMessageToThread: (...args) => require('internal/worker').postMessageToThread(...args),
  threadId: state.threadId, threadName: state.threadName, SHARE_ENV, Worker, parentPort: state.parentPort, workerData: state.workerData,
  BroadcastChannel: m.BroadcastChannel, setEnvironmentData, getEnvironmentData,
};
require('internal/util').defineLazyProperties(module.exports, 'internal/locks', ['locks']);
