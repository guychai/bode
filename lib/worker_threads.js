'use strict';
const m = require('internal/worker/messaging');
const { uncloneable, untransferable, markTransferMode, markAsUntransferable } = require('internal/worker/js_transferable');
const { SHARE_ENV, getEnvironmentData, setEnvironmentData, Worker, state, told } = require('internal/worker');
module.exports = {
  isInternalThread: state.isLoader, isMainThread: state.isMainThread, MessagePort: m.MessagePort, MessageChannel: m.MessageChannel,
  /** Has no effect on what already is in a message. */
  markAsUncloneable(value) {
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null || ArrayBuffer.isView(value) || /ArrayBuffer$/.test(sys.kindOf(value))) return;
    uncloneable.any = true;
    markTransferMode(value, false, false);
  },
  markAsUntransferable,
  // (memory that an addon lends is marked by Node itself)
  isMarkedAsUntransferable: (obj) => ((typeof obj === 'object' && obj !== null) || typeof obj === 'function') && (untransferable.has(obj) || (sys.kindOf(obj) === 'ArrayBuffer' && sys.addonOwns(obj))),
  moveMessagePortToContext: m.moveMessagePortToContext, receiveMessageOnPort: m.receiveMessageOnPort, resourceLimits: state.resourceLimits,
  postMessageToThread: require('internal/worker').postMessageToThread,
  threadId: state.threadId, threadName: state.threadName, SHARE_ENV, Worker, parentPort: state.parentPort, workerData: state.workerData,
  BroadcastChannel: m.BroadcastChannel, setEnvironmentData, getEnvironmentData,
};
require('internal/util').defineLazyProperties(module.exports, 'internal/locks', ['locks']);
// this module is a part of the library's image, so a thread has it before it knows what it is
told.push(({ isLoader, isMainThread, resourceLimits, threadId, threadName, parentPort, workerData }) => {
  Object.assign(module.exports, { isInternalThread: isLoader, isMainThread, resourceLimits, threadId, threadName, parentPort, workerData });
});
