# npm, npx, pnpm, yarn of both kinds and corepack, against a registry of our own.
AT=$PWD REG=http://127.0.0.1:4873/
serve node registry.cjs; ready 4873
npmrc() { printf 'registry=%s\naudit=false\nupdate-notifier=false\n//127.0.0.1:4873/:_authToken=x\nprogress=false\n' $REG > ~/.npmrc; }
unset npm_config_nodedir
files() { find . -path ./.cache -prune -o \( -type f -o -type l \) -print | grep -v '/build/\|/node_gyp_bins\|\.yarn/cache\|/npm-debug' | sort; }
export -f files
fresh() { rm -rf ~/w && mkdir ~/w && cd ~/w && echo "$1" > package.json; }
APP='{"name":"app","version":"1.0.0","license":"MIT","scripts":{"pretest":"echo before","test":"node -e \"console.log(process.env.npm_lifecycle_event, process.env.npm_package_version, process.argv.slice(1))\"","posttest":"echo after","bad":"exit 7","right":"right a b","sig":"kill -TERM $$"},"dependencies":{"right":"^1.0.0","scripts":"1"},"devDependencies":{"left":"2"},"allowScripts":{"scripts":true,"native":true,"breaks":true}}'
SPACES='{"name":"root","version":"1.0.0","private":true,"workspaces":["packages/*"],"scripts":{"build":"echo root"}}'
spaces() { fresh "$SPACES"; mkdir -p packages/{a,b}
  echo '{"name":"a","version":"1.0.0","dependencies":{"b":"1.0.0","left":"1"},"scripts":{"build":"echo building a; node -p \"require(\\\"b\\\")\""}}' > packages/a/package.json
  echo '{"name":"b","version":"1.0.0","dependencies":{"left":"2"},"scripts":{"build":"echo building b"},"bin":"b.js"}' > packages/b/package.json
  printf '#!/usr/bin/env node\nmodule.exports = "b with " + require("left");' > packages/b/b.js; }

npms() {
npmrc
NPM="node $AT/node_modules/npm/bin/npm-cli.js" NPX="node $AT/node_modules/npm/bin/npx-cli.js"
fresh "$APP"
t npm-install $NPM install --foreground-scripts
t npm-files bash -c files
t npm-lock cat package-lock.json
t npm-ls $NPM ls --all
t npm-ls-json $NPM ls --json --long
t npm-test $NPM test -- x 'y z'
t npm-bad $NPM run bad
t npm-signal $NPM run sig
t npm-run $NPM run
t npm-run-right $NPM run right -s
t npm-none $NPM run nothing
t npx $NPX right 1 2
t npx-fetch $NPX --yes create-thing a
t npm-exec $NPM exec -c 'echo $npm_lifecycle_event; right z'
t npm-outdated $NPM outdated
t npm-explain $NPM explain left
t npm-fund $NPM fund
t npm-query $NPM query '#left'
t npm-view $NPM view left versions dist-tags --json
t npm-view-text $NPM view right
t npm-ci $NPM ci --ignore-scripts
t npm-add $NPM install @our/scoped --save-exact --legacy-peer-deps
t npm-peer $NPM install @our/scoped left@1
t npm-uninstall $NPM uninstall right
t npm-prune $NPM prune --omit=dev
t npm-pkg $NPM pkg set scripts.x='echo x' keywords[]=k
t npm-pkg-get $NPM pkg get
t npm-version $NPM version minor --no-git-tag-version
t npm-pack $NPM pack --json
t npm-publish $NPM publish --access public
t npm-publish-again $NPM publish
t npm-dedupe $NPM dedupe
t npm-create $NPM create thing b
t npm-none-such $NPM install no-such-package
t npm-no-version $NPM install left@9
t npm-breaks $NPM install breaks
t npm-config $NPM config get registry
t npm-help $NPM help-search nothing-at-all
t npm-usage $NPM instal --help
t npm-unknown $NPM isntall
t npm-offline $NPM install left --offline
t npm-cache $NPM cache ls
t npm-cache-verify $NPM cache verify
LIMIT=200 t npm-native env npm_config_nodedir=/opt/node $NPM install native
t npm-native-use node -p 'require("native")'
# (bode finds the headers beside itself, Node would ask the network for them)
LIMIT=200 t npm-rebuild env npm_config_nodedir=/opt/node $NPM rebuild
spaces
t npm-spaces $NPM install
t npm-spaces-run $NPM run build --workspaces --include-workspace-root
t npm-spaces-one $NPM run build -w a
t npm-spaces-ls $NPM ls
t npm-link bash -c 'mkdir -p ~/global && cd packages/b && npm link --prefix ~/global && ls -l ~/global/bin | sed "s/.* b/b/"'
fresh '{}'
t npm-init $NPM init -y
}

pnpms() {
npmrc
PNPM="node $(ls $AT/node_modules/pnpm/bin/pnpm.*js | head -1)"
export PNPM_HOME=~/pnpm npm_config_store_dir=~/store
fresh "$APP"
t pnpm-install $PNPM install
t pnpm-files bash -c files
t pnpm-lock cat pnpm-lock.yaml
t pnpm-approve $PNPM approve-builds --all
t pnpm-ls $PNPM ls --depth 5
t pnpm-test $PNPM test x 'y z'
t pnpm-bad $PNPM bad
t pnpm-exec $PNPM exec right 1
t pnpm-dlx $PNPM dlx create-thing q
t pnpm-why $PNPM why left
t pnpm-add $PNPM add @our/scoped
t pnpm-outdated $PNPM outdated
t pnpm-remove $PNPM remove right
t pnpm-frozen $PNPM install --frozen-lockfile --offline
t pnpm-none $PNPM add no-such-package
t pnpm-store $PNPM store status
t pnpm-pack $PNPM pack
t pnpm-deploy $PNPM licenses list
spaces; printf 'packages:\n  - packages/*\nlinkWorkspacePackages: true\n' > pnpm-workspace.yaml
t pnpm-spaces $PNPM install
t pnpm-spaces-run $PNPM -r run build
t pnpm-spaces-filter $PNPM --filter a... run build
t pnpm-hoisted bash -c "rm -rf node_modules packages/*/node_modules; $PNPM install --node-linker=hoisted; files"
}

yarns() {
npmrc
Y1="node $AT/node_modules/yarn/bin/yarn.js"
fresh "$APP"
t yarn-install $Y1 install
t yarn-files bash -c files
t yarn-lock cat yarn.lock
t yarn-list $Y1 list
t yarn-test $Y1 test x 'y z'
t yarn-bad $Y1 run bad
t yarn-exec $Y1 right 1
t yarn-add $Y1 add @our/scoped --exact
t yarn-why $Y1 why left
t yarn-outdated $Y1 outdated
t yarn-remove $Y1 remove right
t yarn-frozen $Y1 install --frozen-lockfile --offline
t yarn-create $Y1 create thing a
t yarn-pack $Y1 pack
t yarn-none $Y1 add no-such-package
t yarn-check $Y1 check
spaces
t yarn-spaces $Y1 install
t yarn-spaces-run $Y1 workspaces run build
t yarn-spaces-info $Y1 workspaces info
}

berry() {
npmrc
local linker=$1
Y4="node $AT/node_modules/@yarnpkg/cli-dist/bin/yarn.js"
export YARN_NPM_REGISTRY_SERVER=$REG YARN_UNSAFE_HTTP_WHITELIST=127.0.0.1 YARN_ENABLE_TELEMETRY=0 YARN_ENABLE_IMMUTABLE_INSTALLS=false YARN_NPM_MINIMAL_AGE_GATE=0
  export YARN_NODE_LINKER=$linker
  fresh "$APP"; touch yarn.lock
  t berry-$linker-install $Y4 install
  t berry-$linker-files files
  t berry-$linker-lock cat yarn.lock
  t berry-$linker-test $Y4 test x 'y z'
  t berry-$linker-exec $Y4 right 1
  t berry-$linker-node $Y4 node -p 'require("right") + require.resolve("left")'
  t berry-$linker-add $Y4 add @our/scoped
  t berry-$linker-esm bash -c "echo 'import x from \"@our/scoped\"; console.log(x)' > m.mjs; $Y4 node m.mjs"
  t berry-$linker-why $Y4 why left -R
  t berry-$linker-remove $Y4 remove right
  t berry-$linker-dlx $Y4 dlx create-thing a
  t berry-$linker-info $Y4 info --all --json
  t berry-$linker-pack $Y4 pack
  t berry-$linker-none $Y4 add no-such-package
  spaces; touch yarn.lock
  t berry-$linker-spaces $Y4 install
  t berry-$linker-spaces-run $Y4 workspaces foreach -At run build # (not in parallel, since the order of what they print is chance then)
}
berry_modules() { berry node-modules; }; berry_pnp() { berry pnp; }; berry_pnpm() { berry pnpm; }

corepacks() {
npmrc
export COREPACK_NPM_REGISTRY=${REG%/} COREPACK_INTEGRITY_KEYS=0 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
CP="node $AT/node_modules/corepack/dist/corepack.js"
fresh '{"name":"c","version":"1.0.0","packageManager":"yarn@1.22.22"}'
t corepack-yarn $CP yarn --version
t corepack-wrong $CP pnpm --version
t corepack-use $CP use pnpm@$(node -p "require('$AT/node_modules/pnpm/package.json').version")
t corepack-enable bash -c "mkdir ~/bin2; $CP enable --install-directory ~/bin2; ls ~/bin2; PATH=~/bin2:\$PATH pnpm --version"
}
parts npms pnpms yarns berry_modules berry_pnp berry_pnpm corepacks
stop
