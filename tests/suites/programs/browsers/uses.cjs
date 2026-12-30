'use strict';
const http = require('http'), { once } = require('events'), executablePath = process.env.CHROME, args = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'];
const page = '<!doctype html><title>Shop</title><h1>Hello</h1><input id=n><button onclick="document.title = n.value; console.log(\'pressed\', n.value.length)">Go</button><script src=/a.js></script>';
const png = (b) => [Buffer.isBuffer(b) || b instanceof Uint8Array, Buffer.from(b).subarray(1, 4).toString(), b.length > 1000];
const failed = async (f) => { try { return ['no error', await f()]; } catch (e) { return [e.constructor.name, e.message.split('\n')[0].replace(/:\d{4,5}/g, ':PORT')]; } };
const uses = {
  async puppeteer(url, seen, way) {
    const p = require('puppeteer-core'), b = await p.launch({ executablePath, args, pipe: way === 'pipe', headless: true }), t = await b.newPage(), said = [];
    t.on('console', (m) => said.push([m.type(), m.text()])); t.on('pageerror', (e) => said.push(['error', e.message]));
    await t.setRequestInterception(true); t.on('request', (r) => (r.url().endsWith('/a.js') ? r.respond({ contentType: 'text/javascript', body: 'console.log("replaced")' }) : r.continue()));
    const answer = await t.goto(url), out = [answer.status(), answer.headers()['x-from'], await t.title()];
    await t.type('#n', 'Käse 🧀'); await t.click('button'); out.push(await t.title(), await t.$eval('h1', (e) => e.textContent), await t.evaluate((a, b) => ({ sum: a + b, at: location.pathname, none: undefined, big: 'x'.repeat(300000).length }), 1, 2));
    await t.exposeFunction('twice', (n) => n * 2); out.push(await t.evaluate(() => window.twice(21)), await failed(() => t.evaluate(() => { throw new TypeError('in the page'); })), await failed(() => t.waitForSelector('#never', { timeout: 200 })), await failed(() => t.goto('http://127.0.0.1:1/')));
    out.push(png(await t.screenshot()), Buffer.from(await t.pdf()).subarray(0, 5).toString(), said, (await b.pages()).length); await b.close(); return [...out, b.connected];
  },
  async playwright(url, seen, way) {
    const { chromium } = require('playwright-core'), server = way && await chromium.launchServer({ executablePath, args }), b = server ? await chromium.connect(server.wsEndpoint()) : await chromium.launch({ executablePath, args });
    const c = await b.newContext({ locale: 'de-DE', viewport: { width: 300, height: 200 } }), t = await c.newPage(), said = []; t.on('console', (m) => said.push([m.type(), m.text()]));
    await c.route('**/a.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'console.log(navigator.language, innerWidth)' })); await c.tracing.start({ snapshots: true, screenshots: true });
    const answer = await t.goto(url), out = [answer.status(), await t.title()]; await t.locator('#n').fill('Käse 🧀'); await t.getByRole('button', { name: 'Go' }).click(); out.push(await t.title(), await t.locator('h1').allTextContents());
    out.push(await failed(() => t.locator('#never').click({ timeout: 200 })), await (await c.request.get(`${url}json`)).json(), png(await t.screenshot()), await c.storageState());
    await c.tracing.stop({ path: '/tmp/trace.zip' }); out.push(require('fs').readFileSync('/tmp/trace.zip').subarray(0, 2).toString(), said); await b.close(); await server?.close(); return out;
  },
};
(async () => {
  const [, , name, way] = process.argv, seen = [];
  const s = http.createServer((q, r) => { seen.push(`${q.method} ${q.url}`); if (q.url === '/json') { r.setHeader('content-type', 'application/json'); r.end('{"a":[1]}'); } else { r.setHeader('x-from', 'here'); r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(q.url === '/a.js' ? 'nobody' : page); } }).listen(0, '127.0.0.1');
  await once(s, 'listening'); process.on('exit', (c) => console.log('exit', c));
  console.log(require('util').inspect(await uses[name](`http://127.0.0.1:${s.address().port}/`, seen, way), { depth: 8, breakLength: 160 }), seen.filter((x) => !x.includes('favicon'))); s.closeAllConnections(); s.close();
})();
