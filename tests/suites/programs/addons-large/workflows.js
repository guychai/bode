const { proxyActivities, sleep, condition, defineSignal, setHandler, workflowInfo, uuid4 } = require('@temporalio/workflow');
const { greet } = proxyActivities({ startToCloseTimeout: '10s' });
const go = defineSignal('go');
exports.greets = async function greets(name) {
  let more = '';
  setHandler(go, (x) => { more += x; });
  await sleep(100);
  await condition(() => more !== '', '1h');
  const all = await Promise.all([greet(name), greet(more)]);
  return { all, id: workflowInfo().workflowId, random: [Math.random() < 1, uuid4().length], zone: typeof Date.now() };
};
