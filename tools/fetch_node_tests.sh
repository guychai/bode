#!/bin/sh
# Fetches Node's own test suite (test/ only) at the version bode targets.
set -eu
tag=v26.15.1
cd "$(dirname "$0")/../third_party"
if [ -d node ]; then echo "third_party/node already exists"; exit 0; fi
git clone -q --depth 1 --filter=blob:none --sparse --branch "$tag" https://github.com/nodejs/node.git node
git -C node sparse-checkout set --no-cone '/*' '!/*/' '/test/' '/tools/pseudo-tty.py'
echo "fetched Node $tag tests"
