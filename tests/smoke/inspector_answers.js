'use strict';
// What the inspector says of values, errors and the console, in the words of V8.
const assert = require('node:assert');
const { Session, console: seen, open } = require('node:inspector');
const inspector = require('node:inspector/promises');

(async () => {
  const session = new inspector.Session();
  session.connect();
  const calls = [];
  session.on('Runtime.consoleAPICalled', ({ params }) => calls.push(params.args));
  await session.post('Runtime.enable');
  const evaluate = (expression, more) => session.post('Runtime.evaluate', { expression, ...more });

  // the console turns what `%s` and its like stand for into that
  seen.log('%s %d %i %f %c%o', { toString: () => 'T' }, '42x', 4.7, '1.5e1z', 'color:red', 5, -0);
  assert.deepStrictEqual(calls.pop().map((a) => a.value ?? a.unserializableValue), ['%s %d %i %f %c%o', 'T', 42, 4, 15, 'color:red', 5, '-0']);
  // a table has its rows with it, of the columns that were asked for
  seen.table([{ a: 1, b: 'x' }, { b: 'y', a: 2 }], ['b']);
  const [table, ...rest] = calls.pop();
  assert.strictEqual(rest.length, 0);
  assert.deepStrictEqual(table.preview.properties.map((p) => [p.name, p.valuePreview.properties]), [['0', [{ name: 'b', type: 'string', value: 'x' }]], ['1', [{ name: 'b', type: 'string', value: 'y' }]]]);

  // values with their types; an object that is there twice has a number
  const deep = async (text) => (await evaluate(text, { serializationOptions: { serialization: 'deep' } })).result.deepSerializedValue;
  assert.deepStrictEqual(await deep('10n'), { type: 'bigint', value: '10' });
  assert.deepStrictEqual(await deep('null'), { type: 'null' });
  assert.deepStrictEqual(await deep('const o = { f() {} }; o.self = o; o'), { type: 'object', value: [['f', { type: 'function' }], ['self', { type: 'object', weakLocalObjectReference: 1 }]], weakLocalObjectReference: 1 });
  await assert.rejects(evaluate('1', { serializationOptions: { serialization: 'x' } }), { message: /Unknown serializationOptions\.serialization value x/ });

  // promises that are rejected
  const refused = (await evaluate('Promise.reject(new TypeError("q"))', { awaitPromise: true })).exceptionDetails;
  assert.deepStrictEqual([refused.text, refused.lineNumber, refused.columnNumber], ['Uncaught (in promise) TypeError: q', 1, 16]);
  assert.strictEqual((await evaluate('Promise.reject(5)', { awaitPromise: true })).exceptionDetails.text, 'Uncaught (in promise)');

  // what is evaluated is counted like any other script: itself, and each of its functions
  await session.post('Profiler.enable');
  await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  (0, eval)('function first(a) { if (a) return 1; else return 2; } first(1); first(1);\n//# sourceURL=counted.js');
  const { result } = await session.post('Profiler.takePreciseCoverage');
  const { functions } = result.find((s) => s.url === 'counted.js');
  assert.deepStrictEqual(functions.map((f) => [f.functionName, ...f.ranges.map((r) => [r.startOffset, r.count])]), [['', [0, 1]], ['first', [0, 2], [36, 0]]]);
  session.disconnect();

  assert.throws(() => open(70000), { code: 'ERR_OUT_OF_RANGE' });
  assert.throws(() => open(0, 5), TypeError);
  assert.strictEqual(typeof Session, 'function');
  console.log('ok');
})();
