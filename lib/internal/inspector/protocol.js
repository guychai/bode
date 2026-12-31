'use strict';
// The commands of the protocol that take parameters, and what these have to be.
class ProtocolError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data; }
}
const notFound = (method) => new ProtocolError(-32601, `'${method}' wasn't found`);
/** What a handler returns when it will answer later. */
const LATER = Symbol('later');

const location = 'location:object';
const evaluation = 'objectGroup?:string includeCommandLineAPI?:boolean silent?:boolean returnByValue?:boolean generatePreview?:boolean throwOnSideEffect?:boolean timeout?:number';
const specs = {
  __proto__: null,
  'Runtime.awaitPromise': 'promiseObjectId:string returnByValue?:boolean generatePreview?:boolean',
  'Runtime.callFunctionOn': 'functionDeclaration:string objectId?:string arguments?:array silent?:boolean returnByValue?:boolean generatePreview?:boolean userGesture?:boolean awaitPromise?:boolean executionContextId?:int objectGroup?:string throwOnSideEffect?:boolean uniqueContextId?:string serializationOptions?:object',
  'Runtime.compileScript': 'expression:string sourceURL:string persistScript:boolean executionContextId?:int',
  'Runtime.evaluate': `expression:string ${evaluation} contextId?:int userGesture?:boolean awaitPromise?:boolean disableBreaks?:boolean replMode?:boolean allowUnsafeEvalBlockedByCSP?:boolean uniqueContextId?:string serializationOptions?:object`,
  'Runtime.getProperties': 'objectId:string ownProperties?:boolean accessorPropertiesOnly?:boolean generatePreview?:boolean nonIndexedPropertiesOnly?:boolean',
  'Runtime.globalLexicalScopeNames': 'executionContextId?:int', 'Runtime.queryObjects': 'prototypeObjectId:string objectGroup?:string',
  'Runtime.releaseObject': 'objectId:string', 'Runtime.releaseObjectGroup': 'objectGroup:string',
  'Runtime.runScript': 'scriptId:string executionContextId?:int objectGroup?:string silent?:boolean includeCommandLineAPI?:boolean returnByValue?:boolean generatePreview?:boolean awaitPromise?:boolean',
  'Runtime.setAsyncCallStackDepth': 'maxDepth:int', 'Runtime.setCustomObjectFormatterEnabled': 'enabled:boolean', 'Runtime.setMaxCallStackSizeToCapture': 'size:int',
  'Runtime.addBinding': 'name:string executionContextId?:int executionContextName?:string', 'Runtime.removeBinding': 'name:string', 'Runtime.getExceptionDetails': 'errorObjectId:string',
  'Debugger.continueToLocation': `${location} targetCallFrames?:string`, 'Debugger.enable': 'maxScriptsCacheSize?:number',
  'Debugger.evaluateOnCallFrame': `callFrameId:string expression:string ${evaluation}`,
  'Debugger.getPossibleBreakpoints': 'start:object end?:object restrictToFunction?:boolean', 'Debugger.getScriptSource': 'scriptId:string', 'Debugger.getStackTrace': 'stackTraceId:object', 'Debugger.pauseOnAsyncCall': 'parentStackTraceId:object',
  'Debugger.removeBreakpoint': 'breakpointId:string', 'Debugger.restartFrame': 'callFrameId:string mode?:string', 'Debugger.resume': 'terminateOnResume?:boolean',
  'Debugger.searchInContent': 'scriptId:string query:string caseSensitive?:boolean isRegex?:boolean', 'Debugger.setAsyncCallStackDepth': 'maxDepth:int',
  'Debugger.setBlackboxPatterns': 'patterns:array skipAnonymous?:boolean', 'Debugger.setBlackboxedRanges': 'scriptId:string positions:array', 'Debugger.setBlackboxExecutionContexts': 'uniqueIds:array',
  'Debugger.setBreakpoint': `${location} condition?:string`, 'Debugger.setInstrumentationBreakpoint': 'instrumentation:string',
  'Debugger.setBreakpointByUrl': 'lineNumber:int url?:string urlRegex?:string scriptHash?:string columnNumber?:int condition?:string', 'Debugger.setBreakpointOnFunctionCall': 'objectId:string condition?:string',
  'Debugger.setBreakpointsActive': 'active:boolean', 'Debugger.setPauseOnExceptions': 'state:string', 'Debugger.setReturnValue': 'newValue:object',
  'Debugger.setScriptSource': 'scriptId:string scriptSource:string dryRun?:boolean allowTopFrameEditing?:boolean', 'Debugger.setSkipAllPauses': 'skip:boolean',
  'Debugger.setVariableValue': 'scopeNumber:int variableName:string newValue:object callFrameId:string', 'Debugger.stepInto': 'breakOnAsyncCall?:boolean skipList?:array', 'Debugger.stepOver': 'skipList?:array',
  'Profiler.setSamplingInterval': 'interval:int', 'Profiler.startPreciseCoverage': 'callCount?:boolean detailed?:boolean allowTriggeredUpdates?:boolean',
  'HeapProfiler.addInspectedHeapObject': 'heapObjectId:string', 'HeapProfiler.getHeapObjectId': 'objectId:string', 'HeapProfiler.getObjectByHeapObjectId': 'objectId:string objectGroup?:string',
  'HeapProfiler.startSampling': 'samplingInterval?:number stackDepth?:number includeObjectsCollectedByMajorGC?:boolean includeObjectsCollectedByMinorGC?:boolean', 'HeapProfiler.startTrackingHeapObjects': 'trackAllocations?:boolean',
  'HeapProfiler.stopTrackingHeapObjects': 'reportProgress?:boolean treatGlobalObjectsAsRoots?:boolean captureNumericValue?:boolean exposeInternals?:boolean', 'HeapProfiler.takeHeapSnapshot': 'reportProgress?:boolean treatGlobalObjectsAsRoots?:boolean captureNumericValue?:boolean exposeInternals?:boolean',
  'NodeWorker.sendMessageToWorker': 'message:string sessionId:string', 'NodeWorker.enable': 'waitForDebuggerOnStart:boolean', 'NodeWorker.detach': 'sessionId:string',
  'NodeRuntime.notifyWhenWaitingForDisconnect': 'enabled:boolean', 'NodeTracing.start': 'traceConfig:object', 'Target.setAutoAttach': 'autoAttach:boolean waitForDebuggerOnStart:boolean',
  'Network.getRequestPostData': 'requestId:string', 'Network.getResponseBody': 'requestId:string', 'Network.streamResourceContent': 'requestId:string', 'Network.loadNetworkResource': 'url:string',
  'IO.read': 'handle:string offset?:int size?:int', 'IO.close': 'handle:string', 'DOMStorage.clear': 'storageId:object', 'DOMStorage.getDOMStorageItems': 'storageId:object',
  'DOMStorage.removeDOMStorageItem': 'storageId:object key:string', 'DOMStorage.setDOMStorageItem': 'storageId:object key:string value:string', 'Storage.getStorageKey': 'frameId?:string',
};
const checks = {
  __proto__: null, string: (v) => typeof v === 'string', boolean: (v) => typeof v === 'boolean', number: (v) => typeof v === 'number', int: (v) => Number.isInteger(v) && Math.abs(v) <= 2147483648,
  object: (v) => typeof v === 'object' && v !== null && !Array.isArray(v), array: Array.isArray,
};
const parsed = { __proto__: null };
const parse = (spec) => spec.split(' ').map((one) => { const [, name, optional, type] = /^(\w+)(\??):(\w+)$/.exec(one); return { name, optional: optional === '?', type }; });

/** Throws unless `params` are what the command wants. */
function checkParams(method, params) {
  if (specs[method] === undefined) return;
  for (const { name, optional, type } of parsed[method] ??= parse(specs[method])) {
    const v = params[name];
    if (v === undefined) { if (!optional) throw new ProtocolError(-32602, 'Invalid parameters', `Failed to deserialize params.${name} - BINDINGS: mandatory field missing at position 0`); } else if (!checks[type](v)) throw new ProtocolError(-32602, 'Invalid parameters', `Failed to deserialize params.${name} - BINDINGS: ${type === 'int' ? 'int32' : type === 'boolean' ? 'bool' : type} value expected at position 0`);
  }
}

// ---- what /json/protocol tells: tools make their functions from the names in it

const events = {
  __proto__: null, Console: 'messageAdded', Debugger: 'breakpointResolved paused resumed scriptFailedToParse scriptParsed',
  HeapProfiler: 'addHeapSnapshotChunk heapStatsUpdate lastSeenObjectId reportHeapSnapshotProgress resetProfiles', Profiler: 'consoleProfileFinished consoleProfileStarted preciseCoverageDeltaUpdate',
  Runtime: 'bindingCalled consoleAPICalled exceptionRevoked exceptionThrown executionContextCreated executionContextDestroyed executionContextsCleared inspectRequested',
  Network: 'dataReceived loadingFailed loadingFinished requestWillBeSent responseReceived webSocketClosed webSocketCreated webSocketHandshakeResponseReceived',
  NodeRuntime: 'waitingForDebugger waitingForDisconnect', NodeTracing: 'dataCollected tracingComplete', NodeWorker: 'attachedToWorker detachedFromWorker receivedMessageFromWorker',
  Target: 'attachedToTarget targetCreated', DOMStorage: 'domStorageItemAdded domStorageItemRemoved domStorageItemUpdated domStorageItemsCleared',
};
/** Events that never happen here are named too, since tools have a function for each. `domains` gives the commands of each domain by name. */
function describeProtocol(domains) {
  const parameters = (method) => (specs[method] === undefined ? undefined : parse(specs[method]).map(({ name, optional, type }) => ({ name, optional: optional || undefined, type: type === 'int' ? 'integer' : type })));
  return { version: { major: '1', minor: '0' }, domains: Object.keys(domains).map((domain) => ({
    domain, commands: Object.keys(domains[domain]()).map((name) => ({ name, parameters: parameters(`${domain}.${name}`) })), events: events[domain]?.split(' ').map((name) => ({ name })),
  })) };
}

module.exports = { ProtocolError, notFound, checkParams, describeProtocol, LATER };
