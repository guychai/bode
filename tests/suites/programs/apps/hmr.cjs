// What a browser does with vite's development server: asks for the page and its modules, and hears of changes.
const fs = require('fs'), path = require('path'), WebSocket = require('ws'), url = 'http://127.0.0.1:5301';
(async () => {
  const get = async (p) => { const r = await fetch(url + p, { headers: { accept: '*/*' } }), t = await r.text(); return [r.status, r.headers.get('content-type'), t]; };
  const page = await get('/'), token = /token = "([\w-]+)"/i.exec((await get('/@vite/client'))[2])?.[1];
  console.log(page[0], page[2].includes('/@vite/client'), typeof token);
  for (const p of ['/src/main.jsx', '/src/One.vue', '/src/Two.svelte', '/src/style.scss', '/src/logo.svg', '/src/text.txt?raw', '/src/late.js']) { const [s, type, t] = await get(p); console.log(p, s, type, t.replace(/v=[\da-f]+/g, 'v=V').replace(/t=\d+/g, 't=T').replace(/sourceMappingURL=.*/g, 'map').split('\n').filter((l) => /^import|export/.test(l)).slice(0, 5)); }
  const [, , main] = await get('/src/main.jsx'), dep = /"(\/@fs\/[^"]*react-dom_client[^"]*)"/.exec(main)?.[1]; console.log((await get(dep))[0]);
  const ws = new WebSocket(`ws://127.0.0.1:5301/?token=${token}`, 'vite-hmr'), heard = []; let wake;
  ws.on('message', (d) => { const m = JSON.parse(d); heard.push(m); wake?.(); });
  const until = async (f) => { for (;;) { const m = heard.find(f); if (m) return m; await new Promise((r) => { wake = r; }); } };
  await until((m) => m.type === 'connected');
  const file = path.join(__dirname, 'vite/src/One.vue'), was = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, was.replace('n + 1', 'n + 5')); const u = await until((m) => m.type === 'update'); console.log(u.updates.map((x) => [x.type, x.path, x.acceptedPath]));
  console.log((await get('/src/One.vue'))[2].includes('n + 5')); fs.writeFileSync(file, was);
  ws.close();
})().catch((e) => { console.log(e); process.exit(1); });
