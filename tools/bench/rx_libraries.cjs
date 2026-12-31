// Work for libraries that live on regular expressions, for tools/bench/regexps.mjs. Runs in a folder whose node_modules has them, and in which `texts` is a folder with files to work on.
'use strict';
const fs = require('node:fs'), path = require('node:path'), { createRequire } = require('node:module');
const need = createRequire(path.resolve('x.js')), text = (f) => fs.readFileSync(path.join('texts', f), 'utf8');
const js = text('a.js'), md = text('a.md'), css = text('a.css'), html = text('a.html'), ts = text('a.ts');
const what = {
  marked() { need('marked').parse(md); },
  'markdown-it'() { need('markdown-it')({ linkify: true, typographer: true }).render(md); },
  prismjs() { const p = need('prismjs'); for (const [t, l] of [[js, 'javascript'], [css, 'css'], [html, 'markup']]) p.highlight(t, p.languages[l], l); },
  'highlight.js'() { const h = need('highlight.js'); for (const [t, l] of [[js, 'javascript'], [css, 'css'], [html, 'xml'], [ts, 'typescript']]) h.highlight(t, { language: l }); },
  moo() {
    const moo = need('moo'), lexer = moo.compile({ ws: /[ \t]+/, comment: /\/\/.*?$|\/\*[^]*?\*\//, number: /0|[1-9][0-9]*/, string: /"(?:\\["\\]|[^\n"\\])*"|'(?:\\['\\]|[^\n'\\])*'/,
      name: { match: /[a-zA-Z_$][\w$]*/, type: moo.keywords({ keyword: ['while', 'if', 'else', 'var', 'function', 'return'] }) }, nl: { match: /\n/, lineBreaks: true }, other: /[^\s\w]/ });
    for (const _ of lexer.reset(js)) { /* only read */ }
  },
  'uglify-js'() { need('uglify-js').minify(js); },
  async terser() { await need('terser').minify(js); },
  'path-to-regexp'() {
    const { match } = need('path-to-regexp'), all = ['/', '/users', '/users/:id', '/users/:id/posts/:post', '/files/*path', '/a{/:b}/c'].map((p) => match(p));
    for (let i = 0; i < 3000; i++) for (const m of all) m(['/users/' + i, '/users/7/posts/' + i, '/files/a/b/' + i, '/a/c', '/none/of/them'][i % 5]);
  },
  semver() { const s = need('semver'); for (let i = 0; i < 300; i++) for (const r of ['^1.2.3', '~2.' + i, '>=1.0.0 <3.0.0 || 5.x', '1.2 - 3.' + i]) s.satisfies(`1.${i}.3-beta.1`, r); },
  'js-yaml'() { const y = need('js-yaml'); const t = y.dump(JSON.parse(text('a.json'))); for (let i = 0; i < 5; i++) y.load(t); },
  postcss() { const p = need('postcss'); for (let i = 0; i < 3; i++) p.parse(css).toString(); },
  moment() { const m = need('moment'); for (let i = 0; i < 2000; i++) m.utc('2026-12-30T10:11:12Z').add(i, 'days').format('dddd, MMMM Do YYYY, h:mm:ss a'), m.utc(`${1 + i % 28}/02/2020`, 'DD/MM/YYYY'); },
  'ua-parser-js'() {
    const UA = need('ua-parser-js'), uas = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', 'curl/8.5.0'];
    for (let i = 0; i < 100; i++) for (const u of uas) (need('ua-parser-js').UAParser ?? UA)(u);
  },
  validator() { const v = need('validator'); for (let i = 0; i < 400; i++) for (const s of [`user${i}@example.com`, 'https://example.com/a?b=c', '192.168.1.' + i, '4111111111111111', 'x y z']) { v.isEmail(s); v.isURL(s); v.isIP(s); v.isUUID(s); v.isCreditCard(s); v.isISO8601(s); } },
  chalk() { const strip = (s) => s.replace(/[\u001B\u009B][[\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\d\/#&.:=?%@~_]+)*|[a-zA-Z\d]+(?:;[-a-zA-Z\d\/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g, ''); for (let i = 0; i < 3000; i++) strip(`\x1b[31mred ${i}\x1b[39m and plain text that goes on`); },
  sax() { const s = need('sax').parser(false, {}); s.write(html).close(); },
  handlebars() { const h = need('handlebars'); for (let i = 0; i < 60; i++) h.compile('<ul>{{#each items}}<li class="{{cls}}">{{name}} {{{raw}}}{{#if last}}!{{/if}}</li>{{/each}}</ul>' + i)({ items: [{ name: 'a<b>', cls: 'x', raw: '<i>' }, { name: 'c&d', last: true }] }); },
  ejs() { const e = need('ejs'); for (let i = 0; i < 100; i++) e.render('<% for (const x of xs) { %><li><%= x %></li>\n<% } %>' + i, { xs: ['a', '<b>', 'c&'] }); },
  pug() { need('pug').render('html\n  body\n    each x in [1,2,3]\n      p.item(class="a" id="b")= x\n    if true\n      span hello #{1 + 2}\n'.repeat(20)); },
  minimatch() { const { minimatch } = need('minimatch'); for (const p of ['**/*.js', 'src/**/{a,b}*.ts', '!(x|y)*', '**/node_modules/**', '*.{js,mjs,cjs}']) for (let i = 0; i < 300; i++) minimatch(`src/lib/a${i}/b${i}.ts`, p); },
};
const only = process.argv.slice(2);
(async () => {
  for (const n of Object.keys(what)) {
    if (only.length > 0 && !only.includes(n)) continue;
    try { await what[n](); } catch (e) { console.error(n, String(e).slice(0, 200)); }
  }
})();
