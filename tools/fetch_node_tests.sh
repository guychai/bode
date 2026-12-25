#!/bin/sh
# Fetches Node's own test suite at the version bode targets, and the headers its native addons are built with.
set -eu
tag=v26.15.1
cd "$(dirname "$0")/../third_party"
if [ -d node ]; then echo "third_party/node already exists"; exit 0; fi
git clone -q --depth 1 --filter=blob:none --sparse --branch "$tag" https://github.com/nodejs/node.git node
git -C node sparse-checkout set --no-cone '/*' '!/*/' '/test/' '/tools/pseudo-tty.py' \
  '/src/node.h' '/src/node_version.h' '/src/node_api*' '/src/js_native_api*' '/deps/uv/include/' '/deps/v8/include/'
echo "fetched Node $tag tests"
