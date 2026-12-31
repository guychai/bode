'use strict';
// React on the server: a page as a stream, with components, hooks and a context.
const React = require('react'), { renderToPipeableStream } = require('react-dom/server'), { products, listen } = require('./data');
const { createElement: h, createContext, useContext, useMemo, useState, useId, Suspense, memo } = React, Theme = createContext('light');
const Price = memo(({ value }) => h('span', { className: `price ${useContext(Theme)}` }, value.toFixed(2)));
function Card({ product }) {
  const id = useId(), [count] = useState(1), total = useMemo(() => product.price * count, [product, count]);
  return h('article', { id, className: product.stock ? 'card' : 'card gone', style: { order: product.id, marginTop: 4 } },
    h('h2', null, h('a', { href: `/product/${product.id}` }, product.name)), h('p', null, product.text), h(Price, { value: total }),
    h('ul', null, product.tags.map((t) => h('li', { key: t }, t))), h('button', { disabled: product.stock === 0, onClick: () => {} }, 'Buy ', count));
}
const Page = ({ list, theme }) => h(Theme, { value: theme }, h('html', { lang: 'en' }, h('head', null, h('meta', { charSet: 'utf-8' }), h('title', null, `${list.length} products`)),
  h('body', null, h('header', null, h('h1', null, 'Shop')), h(Suspense, { fallback: h('p', null, '...') }, h('main', null, list.map((p) => h(Card, { key: p.id, product: p }))), h('footer', null, 'The end')))));
listen(require('node:http').createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost'), from = Number(url.searchParams.get('from') ?? 0);
  const { pipe } = renderToPipeableStream(h(Page, { list: products.slice(from, from + 30), theme: url.searchParams.get('theme') ?? 'light' }), {
    onShellReady() { res.setHeader('Content-Type', 'text/html'); pipe(res); }, onError(e) { console.error(e); res.destroy(); } });
}));
