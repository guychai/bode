'use strict';
// Express: pages by EJS, a session with a basket, forms, files.
const express = require('express'), session = require('express-session'), path = require('node:path'), { products, find, listen } = require('./data');
const app = express();
app.set('views', path.join(__dirname, 'views')).set('view engine', 'ejs').set('trust proxy', 1);
app.use(express.static(path.join(__dirname, 'files'), { maxAge: '1h' }));
app.use(express.urlencoded({ extended: false }), express.json());
app.use(session({ secret: 'not a secret', resave: false, saveUninitialized: true, name: 'sid' }));
app.use((req, res, next) => { req.session.basket ??= {}; res.locals.count = Object.values(req.session.basket).reduce((a, b) => a + b, 0); next(); });
app.get('/', (req, res) => { const page = Number(req.query.page ?? 1); res.render('list', { title: 'Shop', products: products.slice(page * 20 - 20, page * 20), page }); });
app.get('/product/:id', (req, res, next) => { const product = find(req.params.id); if (product) res.render('product', { title: product.name, product }); else next(); });
app.post('/basket', (req, res) => { const { basket } = req.session; basket[req.body.id] = (basket[req.body.id] ?? 0) % 9 + Number(req.body.count); res.redirect(303, '/basket'); });
app.get('/basket', (req, res) => res.json({ basket: req.session.basket, count: res.locals.count }));
app.use((req, res) => res.status(404).send('no such page'));
listen(require('node:http').createServer(app));
