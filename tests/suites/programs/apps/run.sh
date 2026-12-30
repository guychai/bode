# Whole applications: built, started, and developed with a server that watches.
B=$PWD/node_modules; export NEXT_TELEMETRY_DISABLED=1 ASTRO_TELEMETRY_DISABLED=1
files() { t "$1" bash -c "cd $2 && find . -type f -size +0 | grep -v '/node_modules/' | sed -E 's/[-.][A-Za-z0-9_-]{8,}(\.[a-z]+)/-H\1/' | sort | head -${3:-60}"; }
get() { node -e 'const [, u, m, b] = process.argv; fetch(u, m ? { method: m, body: b } : {}).then(async (r) => console.log(r.status, r.headers.get("content-type"), r.headers.get("x-a"), (await r.text()).replace(/<script.*?<\/script>|<link[^>]*>/gs, "").slice(0, 600)))' "$@"; }; export -f get
nexts() {
  cd next; LIMIT=200 t next-build node $B/next/dist/bin/next build; files next-files .next/server/app 30
  serve node $B/next/dist/bin/next start -p 5302 -H 127.0.0.1; ready 5302; t next-page bash -c 'get http://127.0.0.1:5302/'; t next-api bash -c 'get "http://127.0.0.1:5302/api/hello?q=1"'; t next-post bash -c 'get http://127.0.0.1:5302/api/hello POST abc'; t next-old bash -c 'get "http://127.0.0.1:5302/old?a=2"'; t next-none bash -c 'get http://127.0.0.1:5302/none'; stop
}
astros() { cd astro; LIMIT=100 t astro-build node $B/astro/bin/astro.mjs build; files astro-files /tmp/astro; t astro-page cat /tmp/astro/text/index.html; }
vites() {
  LIMIT=100 SORTED=1 t vite-build node $B/vite/bin/vite.js build -c vite/vite.config.mjs; files vite-files /tmp/vite; t vite-css bash -c 'cat /tmp/vite/assets/*.css'
  serve node $B/vite/bin/vite.js -c vite/vite.config.mjs --port 5301 --host 127.0.0.1 --strictPort; ready 5301; t vite-dev node hmr.cjs; stop
}
docs() { LIMIT=100 t vitepress node $B/vitepress/bin/vitepress.js build docs; files vitepress-files /tmp/docs; t eleventy node $B/@11ty/eleventy/cmd.cjs --input=site --output=/tmp/site --quiet; t eleventy-page cat /tmp/site/index.html; }
creates() {
  mkdir -p /tmp/new && cd /tmp/new; for k in vanilla-ts react-ts vue svelte; do t create-vite-$k node $B/create-vite/index.js $k --template $k --no-interactive; done; files create-files /tmp/new; t create-next node $B/create-next-app/dist/index.js next-new --js --app --no-eslint --no-tailwind --no-src-dir --no-import-alias --skip-install --disable-git --yes; t create-next-package cat next-new/package.json
}
parts nexts astros vites docs creates
