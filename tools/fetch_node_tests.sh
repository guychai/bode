#!/bin/sh
# Fetches Node's own test suite at the version bode targets, and the headers its native addons are built with.
set -eu
tag=v26.15.1
cd "$(dirname "$0")/../third_party"
if [ -d node ]; then echo "third_party/node already exists"; exit 0; fi
rm -rf node.part # of a run that was stopped
git clone -q --depth 1 --filter=blob:none --sparse --branch "$tag" https://github.com/nodejs/node.git node.part
# besides the tests themselves: files that some of them read, and the headers addons are compiled with
git -C node.part sparse-checkout set --no-cone '/*' '!/*/' '/test/' '/benchmark/' '/doc/api/' '/doc/changelogs/' '/doc/node.1' \
  '/doc/contributing/internal-api.md' '/tools/pseudo-tty.py' '/tools/test.py' '/tools/utils.py' '/tools/icu/' \
  '/deps/acorn/' '/deps/corepack/' '/deps/npm/' '!/deps/npm/docs/' '!/deps/npm/man/' '/deps/uv/include/' '/deps/v8/include/' \
  '/deps/v8/src/objects/intl-objects.h' '/deps/undici/src/package.json' \
  '/src/node.h' '/src/node_buffer.h' '/src/node_object_wrap.h' '/src/node_version.h' '/deps/zlib/zlib.h' '/deps/zlib/zconf.h' '/deps/zlib/chromeconf.h' '/src/node_options.cc' '/src/node_api*' '/src/js_native_api*'
mv node.part node
echo "fetched Node $tag tests"
