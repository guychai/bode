// Addons that are large: a runtime for neural networks, a vector database, data frames, codecs, and a client for workflows. Otherwise as in ../addons.
const fs = require('fs'), os = require('os'), path = require('path');
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'addon-'));
const failed = async (f) => { try { await f(); return 'no error'; } catch (e) { return [e.name, e.code, String(e.message).split('\n')[0]]; } };
const later = (ms) => new Promise((r) => setTimeout(r, ms));
const shape = (o) => Object.keys(o).sort().map((k) => [k, typeof o[k]].join(':')).join(' ');
/** A model of ONNX, written by hand: y = x * w + b, for rows of two numbers. Fields of protobuf: number, then bytes, a text or a number. */
function model() {
  const varint = (n) => { const o = []; for (; n > 127; n = Math.floor(n / 128)) o.push(n % 128 | 128); return Buffer.from([...o, n]); };
  const m = (...fields) => Buffer.concat(fields.map(([k, v]) => (typeof v === 'number' ? Buffer.concat([varint(k * 8), varint(v)]) : Buffer.concat([varint(k * 8 + 2), varint(Buffer.byteLength(v)), Buffer.from(v)]))));
  const value = (name, dims) => m([1, name], [2, m([1, m([1, 1], [2, m(...dims.map((d) => [1, typeof d === 'number' ? m([1, d]) : m([2, d])]))])])]);
  const tensor = (name, dims, data) => m(...dims.map((d) => [1, d]), [2, 1], [8, name], [9, Buffer.from(new Float32Array(data).buffer)]);
  const node = (type, ins, out) => m(...ins.map((i) => [1, i]), [2, out], [4, type]);
  return m([1, 8], [7, m([1, node('MatMul', ['x', 'w'], 'h')], [1, node('Add', ['h', 'b'], 'y')], [2, 'g'], [5, tensor('w', [2, 2], [1, 2, 3, 4])], [5, tensor('b', [2], [10, 20])], [11, value('x', ['n', 2])], [12, value('y', ['n', 2])])], [8, m([1, ''], [2, 13])]);
}
const uses = {
  async 'onnxruntime-node'({ InferenceSession, Tensor }) {
    const s = await InferenceSession.create(model()), run = async (x) => { const { y } = await s.run({ x: new Tensor('float32', x, [x.length / 2, 2]) }); return [y.dims, y.type, [...y.data]]; };
    const many = await Promise.all(Array.from({ length: 20 }, (_, i) => run([i, 1]))), r = [s.inputNames, s.outputNames, await run([1, 2, 3, 4]), many[19], await failed(() => s.run({ z: new Tensor('float32', [1], [1]) })), await failed(() => InferenceSession.create(Buffer.from('nothing')))];
    const at = path.join(temp(), 'm.onnx'); fs.writeFileSync(at, model()); const t = await InferenceSession.create(at, { intraOpNumThreads: 2 }); r.push(t.inputNames); await t.release(); await s.release(); return r;
  },
  async '@lancedb/lancedb'(l) {
    const d = await l.connect(temp()), rows = Array.from({ length: 300 }, (_, i) => ({ id: i, vector: [i, i % 7], text: `row ${i}` })), t = await d.createTable('t', rows);
    const near = (await t.search([5, 5]).limit(3).toArray()).map((r) => [r.id, r._distance, [...r.vector], r.text]); await t.add([{ id: 1000, vector: [0.5, 0.5], text: 'é' }]); await t.delete('id < 100');
    const r = [near, await t.countRows(), await t.countRows('id > 298'), await d.tableNames(), (await t.query().where('id >= 298').select(['id', 'text']).toArray()).map((x) => ({ ...x })).sort((a, b) => a.id - b.id), (await t.schema()).toString(), await t.version() > 1, await failed(() => d.openTable('none')).then((e) => e[0])];
    t.close(); d.close(); return r;
  },
  'nodejs-polars'({ default: pl }) {
    const d = pl.DataFrame({ a: [1, 2, 3, null], b: ['x', 'y', 'x', 'z'], c: [1.5, 2.5, 3.5, 4.5], d: [true, false, null, true] }), at = path.join(temp(), 'a');
    const sum = d.groupBy('b').agg(pl.col('c').sum().alias('s'), pl.col('a').count().alias('n')).sort('b'); d.writeParquet(`${at}.parquet`); d.writeCSV(`${at}.csv`);
    return [d.toString(), d.shape, sum.toRecords(), d.filter(pl.col('c').gt(2)).select('a', 'b').rows(), pl.readParquet(`${at}.parquet`).toRecords(), fs.readFileSync(`${at}.csv`, 'utf8'), d.lazy().withColumn(pl.col('c').multiplyBy(2).alias('e')).collectSync().getColumn('e').toArray(),
      d.join(pl.DataFrame({ b: ['x'], k: [7n] }), { on: 'b', how: 'left' }).toRecords(), (() => { try { d.getColumn('nope'); } catch (e) { return [e.name, String(e.message).split('\n')[0]]; } })()];
  },
  async '@napi-rs/webcodecs'({ VideoEncoder, VideoFrame, VideoDecoder }) {
    const chunks = [], errors = []; let meta; const e = new VideoEncoder({ output: (c, m) => { chunks.push(c); meta ??= m; }, error: (x) => errors.push(x.message) }); e.configure({ codec: 'vp8', width: 64, height: 48, bitrate: 1e5 });
    for (let i = 0; i < 5; i++) { const f = new VideoFrame(new Uint8Array(64 * 48 * 4).fill(40 * i), { format: 'RGBA', codedWidth: 64, codedHeight: 48, timestamp: i * 1e4 }); e.encode(f, { keyFrame: i === 0 }); f.close(); } await e.flush(); e.close();
    const frames = [], d = new VideoDecoder({ output: (f) => { frames.push([f.timestamp, f.codedWidth, f.codedHeight, f.format]); f.close(); }, error: (x) => errors.push(x.message) }); d.configure({ codec: 'vp8', codedWidth: 64, codedHeight: 48 }); for (const c of chunks) d.decode(c); await d.flush(); d.close();
    return [chunks.map((c) => [c.type, c.timestamp]), frames, errors, e.state, (await VideoEncoder.isConfigSupported({ codec: 'nothing', width: 1, height: 1 }).catch((x) => [x.name]))];
  },
  /** A workflow runs once more from what a server would have noted of it: that needs no server, and is all of it otherwise: Rust, a bundle, its own context in a thread. */
  async '@temporalio/worker'({ Worker, bundleWorkflowCode, NativeConnection, Runtime, DefaultLogger }) {
    Runtime.install({ logger: new DefaultLogger('ERROR', () => {}), telemetryOptions: { logging: { forward: {}, filter: 'off' } } });
    const { code } = await bundleWorkflowCode({ workflowsPath: path.join(__dirname, 'workflows.js'), logger: { log() {}, trace() {}, debug() {}, info() {}, warn() {}, error() {} } });
    const text = (x) => ({ payloads: [{ metadata: { encoding: Buffer.from('json/plain').toString('base64') }, data: Buffer.from(JSON.stringify(x)).toString('base64') }] }), queue = { name: 'q', kind: 'TASK_QUEUE_KIND_NORMAL' };
    let id = 0; const event = (type, name, a) => ({ eventId: String(++id), eventTime: new Date(1.7e12 + id * 1000).toISOString(), eventType: `EVENT_TYPE_${type}`, [`${name}EventAttributes`]: a });
    const turn = () => [event('WORKFLOW_TASK_SCHEDULED', 'workflowTaskScheduled', { taskQueue: queue, startToCloseTimeout: '10s', attempt: 1 }), event('WORKFLOW_TASK_STARTED', 'workflowTaskStarted', { scheduledEventId: String(id - 0), identity: 'i', requestId: 'r' }), event('WORKFLOW_TASK_COMPLETED', 'workflowTaskCompleted', { scheduledEventId: String(id - 1), startedEventId: String(id), identity: 'i' })];
    const activity = (n, x) => event('ACTIVITY_TASK_SCHEDULED', 'activityTaskScheduled', { activityId: String(n), activityType: { name: 'greet' }, taskQueue: queue, input: text(x), startToCloseTimeout: '10s', workflowTaskCompletedEventId: String(id) });
    const past = [event('WORKFLOW_EXECUTION_STARTED', 'workflowExecutionStarted', { workflowType: { name: 'greets' }, taskQueue: queue, input: text('Ann'), originalExecutionRunId: 'r1', firstExecutionRunId: 'r1', identity: 'i', attempt: 1, workflowId: 'w1', workflowTaskTimeout: '10s', workflowRunTimeout: '0s', workflowExecutionTimeout: '0s' }), ...turn(),
      event('TIMER_STARTED', 'timerStarted', { timerId: '1', startToFireTimeout: '0.1s', workflowTaskCompletedEventId: '4' }), event('TIMER_FIRED', 'timerFired', { timerId: '1', startedEventId: '5' }), ...turn(),
      event('TIMER_STARTED', 'timerStarted', { timerId: '2', startToFireTimeout: '3600s', workflowTaskCompletedEventId: '9' }), event('WORKFLOW_EXECUTION_SIGNALED', 'workflowExecutionSignaled', { signalName: 'go', input: text('Bo'), identity: 'i' }), ...turn()];
    const all = [...past, event('TIMER_CANCELED', 'timerCanceled', { timerId: '2', startedEventId: '10', workflowTaskCompletedEventId: '14', identity: 'i' }), activity(1, 'Ann'), activity(2, 'Bo')];
    for (const [n, x] of [[16, 'hello Ann'], [17, 'hello Bo']]) all.push(event('ACTIVITY_TASK_STARTED', 'activityTaskStarted', { scheduledEventId: String(n), identity: 'i', requestId: 'r', attempt: 1 }), event('ACTIVITY_TASK_COMPLETED', 'activityTaskCompleted', { result: text(x), scheduledEventId: String(n), startedEventId: String(id - 0), identity: 'i' }));
    all.push(...turn(), event('WORKFLOW_EXECUTION_COMPLETED', 'workflowExecutionCompleted', { result: text({}), workflowTaskCompletedEventId: String(id) }));
    const options = { workflowBundle: { code }, replayName: 'again' }, again = (events) => Worker.runReplayHistory(options, { events }, 'w1').then(() => 'replayed', (e) => [e.name, e.message.split('\\n')[0].slice(0, 300)]);
    const r = [await again(all), await again(past)];
    const other = structuredClone(all); other[4] = { ...other[15], eventId: '5' };
    r.push(await again(other), await failed(() => NativeConnection.connect({ address: '127.0.0.1:9' })), code.length > 1e5);
    await Runtime.instance().shutdown(); return r;
  },
};
const show = async (name) => { try { return require('util').inspect(await uses[name](require(name)), { depth: 8, breakLength: 160 }); } catch (e) { return `THROWN ${e.stack.split('\n').slice(0, 6).join('\n')}`; } };
if (!isMainThread) show(workerData).then((t) => parentPort.postMessage(t));
else if (process.argv[2] === '--list') console.log(Object.keys(uses).join('\n'));
else (async () => {
  const [, , name, how] = process.argv;
  if (how !== 'threads') { console.log(await show(name)); process.on('exit', (c) => console.log('exit', c)); return; }
  const one = () => new Promise((r) => { let t = 'nothing'; new Worker(__filename, { workerData: name }).on('message', (m) => { t = m; }).on('error', (e) => { t = `error ${e.message}`; }).on('exit', (c) => r(`${t}\nworker ${c}`)); });
  const all = await Promise.all([one(), one()]), late = await one();
  console.log(all[0], all[1] === all[0] ? 'both' : all[1], late === all[0] ? 'late' : late);
})();
