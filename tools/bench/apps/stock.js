'use strict';
// Hono in front of node:sqlite: queries with a join, changes in transactions.
const { Hono } = require('hono'), { serve } = require('@hono/node-server'), { DatabaseSync } = require('node:sqlite'), { products } = require('./data');
const db = new DatabaseSync(':memory:'), app = new Hono();
db.exec('CREATE TABLE author (id INTEGER PRIMARY KEY, name TEXT, mail TEXT); CREATE TABLE product (id INTEGER PRIMARY KEY, name TEXT, price REAL, stock INTEGER, text TEXT, author INTEGER REFERENCES author); CREATE TABLE sale (id INTEGER PRIMARY KEY, product INTEGER, count INTEGER); CREATE INDEX by_author ON product (author); CREATE INDEX by_product ON sale (product)');
const author = db.prepare('INSERT OR IGNORE INTO author VALUES (?, ?, ?)'), product = db.prepare('INSERT INTO product VALUES (?, ?, ?, ?, ?, ?)');
for (const p of products) { author.run(p.author.id, p.author.name, p.author.mail); product.run(p.id, p.name, p.price, p.stock + 1000000, p.text, p.author.id); }
const list = db.prepare('SELECT p.id, p.name, p.price, p.stock, a.name AS author FROM product p JOIN author a ON a.id = p.author WHERE p.price > ? ORDER BY p.price LIMIT 20');
const one = db.prepare('SELECT p.*, (SELECT count(*) FROM sale WHERE product = p.id) AS sales FROM product p WHERE id = ?');
const sell = db.prepare('UPDATE product SET stock = stock - $count WHERE id = $id AND stock >= $count'), note = db.prepare('INSERT INTO sale (product, count) VALUES (?, ?)'), forget = db.prepare('DELETE FROM sale WHERE id <= ?');
app.use(async (c, next) => { await next(); c.header('X-By', 'hono'); });
app.get('/products', (c) => c.json(list.all(Number(c.req.query('above') ?? 0))));
app.get('/products/:id', (c) => { const p = one.get(Number(c.req.param('id'))); return p === undefined ? c.json({ error: 'none' }, 404) : c.json(p); });
app.post('/sales', async (c) => {
  const { id, count } = await c.req.json();
  db.exec('BEGIN');
  const { changes } = sell.run({ id, count });
  if (changes === 1) { const { lastInsertRowid } = note.run(id, count); forget.run(Number(lastInsertRowid) - 1000); }
  db.exec('COMMIT');
  return c.json({ sold: changes === 1 }, changes === 1 ? 201 : 409);
});
serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (at) => console.log(at.port));
