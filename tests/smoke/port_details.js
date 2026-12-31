// What programs see of `on…` attributes, message ports and channels beyond the messages themselves.
const { MessageChannel, BroadcastChannel, receiveMessageOnPort, markAsUncloneable, moveMessagePortToContext, postMessageToThread } = require('worker_threads');
const { getEventListeners } = require('events'), vm = require('vm');
const tell = (name, f) => { try { console.log(name, f()); } catch (e) { console.log(name, 'throws', e.name, e.code, e.message); } };
const turns = (n = 4) => new Promise((resolve) => { const f = () => (n-- > 0 ? setImmediate(f) : resolve()); f(); });
const log = [], note = (what) => () => log.push(what), told = (name) => console.log(name, log.splice(0).join());

// an attribute keeps its place among the listeners
const signal = () => { const { signal: s } = new AbortController(); return [s, () => s.dispatchEvent(new Event('abort'))]; };
{
  const [s, go] = signal();
  s.onabort = note('first'); s.addEventListener('abort', note('listener')); go(); told('attribute');
  s.onabort = null; go(); told('null'); console.log(getEventListeners(s, 'abort').length, s.onabort);
  s.onabort = note('again'); go(); told('again');
  s.removeEventListener('abort', getEventListeners(s, 'abort')[0]); go(); told('removed');
}
{ const [s, go] = signal(); s.onabort = null; s.addEventListener('abort', note('listener')); s.onabort = note('attribute'); go(); told('null first'); }
{ const [s, go] = signal(); s.onabort = {}; s.addEventListener('abort', note('listener')); go(); s.onabort = note('attribute'); go(); told('object first'); }
{ const [s, go] = signal(); s.addEventListener('abort', () => { log.push(1); s.onabort = null; }); s.onabort = note('no'); s.addEventListener('abort', note(2)); go(); told('null meanwhile'); }

(async () => {
  {
    const { port1, port2 } = new MessageChannel();
    port2.onmessage = (e) => log.push(e.data); console.log('function', port2.hasRef(), port2.listenerCount('message'));
    port1.postMessage(1); await turns(); port2.onmessage = null; port1.postMessage(2); await turns(); told('null'); console.log(port2.hasRef(), port2.listenerCount('message'));
    port2.onmessage = {}; await turns(); port2.addEventListener('message', (e) => log.push(e.data)); await turns(); told('a message waits');
    port2.on('close', note('close')); port2.addEventListener('close', (e) => log.push(e.constructor.name, e.type, e.isTrusted));
    port1.close(note('callback')); await turns(); told('closed'); console.log(port2.listenerCount('close'), port1.listenerCount('close'));
  }
  const f = () => {}; markAsUncloneable(f); tell('function', () => new MessageChannel().port1.postMessage({ f }));
  const channel = new BroadcastChannel('c'); tell('open', () => receiveMessageOnPort(channel)); channel.close(); tell('closed', () => receiveMessageOnPort(channel));

  const { port1, port2 } = new MessageChannel(), context = vm.createContext({ log: [] });
  tell('no context', () => moveMessagePortToContext(port1, {}));
  const moved = context.port = moveMessagePortToContext(port1, context); console.log(Object.keys(moved));
  vm.runInContext('port.onmessage = (e) => log.push(e.data); port.onclose = () => log.push("onclose"); port.start()', context);
  port2.postMessage('moved'); await turns(); port2.close(); await turns(); console.log([...context.log]);

  for (const [id, value] of [[0, f], [99, f], ['1', f], [99, 1]]) await postMessageToThread(id, value).catch((e) => console.log(id, e.code, e.message));
})();
