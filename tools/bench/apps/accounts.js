'use strict';
// Fastify: schemas for what comes and goes, and tokens (JWT).
const fastify = require('fastify')(), { products, find } = require('./data');
fastify.register(require('@fastify/jwt'), { secret: 'not a secret either, but long enough' });
const product = { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, price: { type: 'number' }, tags: { type: 'array', items: { type: 'string' } } } };
fastify.decorate('known', async (req) => { await req.jwtVerify(); });
fastify.post('/login', { schema: { body: { type: 'object', required: ['name', 'word'], properties: { name: { type: 'string', minLength: 2 }, word: { type: 'string' } } } } },
  async (req) => ({ token: fastify.jwt.sign({ name: req.body.name, role: 'user' }, { expiresIn: '1h' }) }));
fastify.register(async (f) => {
  f.addHook('onRequest', f.known);
  f.get('/products', { schema: { querystring: { type: 'object', properties: { from: { type: 'integer', default: 0 }, count: { type: 'integer', maximum: 50, default: 20 } } }, response: { 200: { type: 'array', items: product } } } },
    async (req) => products.slice(req.query.from, req.query.from + req.query.count));
  f.get('/products/:id', { schema: { params: { type: 'object', properties: { id: { type: 'integer' } } }, response: { 200: product } } }, async (req, reply) => find(req.params.id) ?? reply.code(404).send({ error: 'none' }));
  f.post('/orders', { schema: { body: { type: 'object', required: ['lines'], additionalProperties: false, properties: { note: { type: 'string', maxLength: 200 },
    lines: { type: 'array', minItems: 1, items: { type: 'object', required: ['id', 'count'], properties: { id: { type: 'integer' }, count: { type: 'integer', minimum: 1 } } } } } } } },
  async (req) => ({ by: req.user.name, total: req.body.lines.reduce((sum, l) => sum + find(l.id).price * l.count, 0), lines: req.body.lines }));
});
fastify.listen({ port: 0, host: '127.0.0.1' }).then(() => console.log(fastify.server.address().port));
