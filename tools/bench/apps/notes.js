'use strict';
// Koa: pages by Pug, an interface in JSON, errors by exceptions.
const Koa = require('koa'), { Router } = require('@koa/router'), { bodyParser } = require('@koa/bodyparser'), pug = require('pug'), path = require('node:path'), { products, listen } = require('./data');
const app = new Koa(), router = new Router(), page = pug.compileFile(path.join(__dirname, 'views/notes.pug'));
const notes = new Map(products.slice(0, 30).map((p) => [p.id, { id: p.id, name: p.name, text: p.text, tags: p.tags, done: p.stock === 0 }]));
app.use(async (ctx, next) => {
  const from = process.hrtime.bigint();
  try { await next(); } catch (e) { ctx.status = e.status ?? 500; ctx.body = { error: e.message }; }
  ctx.set('X-Response-Time', `${Number(process.hrtime.bigint() - from) / 1e6} ms`);
});
app.use(bodyParser());
router.get('/', (ctx) => { ctx.type = 'html'; ctx.body = page({ title: 'Notes', notes: [...notes.values()] }); });
router.get('/notes', (ctx) => { const { tag } = ctx.query; ctx.body = [...notes.values()].filter((n) => tag === undefined || n.tags.includes(tag)); });
router.get('/notes/:id', (ctx) => { const n = notes.get(Number(ctx.params.id)); if (n === undefined) ctx.throw(404, 'no such note'); ctx.body = n; });
router.put('/notes/:id', async (ctx) => {
  const { name, text, tags = [] } = ctx.request.body, id = Number(ctx.params.id);
  if (typeof name !== 'string') ctx.throw(400, 'a name is needed');
  await null;
  notes.set(id, { id, name, text, tags, done: false });
  ctx.body = notes.get(id);
});
app.use(router.routes()).use(router.allowedMethods());
listen(require('node:http').createServer(app.callback()));
