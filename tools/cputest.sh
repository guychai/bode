#!/bin/sh
# Does bode work on processors as old as it says, x86-64-v2? No instruction of the binary may be newer, and it has to work on an emulated Nehalem, which has
# neither AVX nor BMI, and nothing for AES or carry-less products either: some smoke tests, WebAssembly by the interpreter, and all hashes and
# ciphers with the results of the real processor. ALWAYS='names...' chooses the tests that run with BODE_JIT=always. It needs docker and binutils, and takes the container and qemu from the network.
#
#   tools/cputest.sh [PROCESSOR...]       (BIN=./bode; Nehalem, and all others that qemu has)
cd "$(dirname "$0")/.." || exit
if [ "$1" != --there ]; then
  bin=$(realpath "${BIN:-bode}")
  # (what asks the processor first is machine code that bode writes itself; that is not in the binary as code)
  newer=$(objdump -d --no-show-raw-insn "$bin" | grep -P '^ +[0-9a-f]+:\t(v[a-z0-9]+ .*%[xyz]mm|(andn|bextr|bls[a-z]+|bzhi|lzcnt|movbe|mulx|pdep|pext|rorx|sarx|shlx|shrx)[lqw]? )')
  if [ -n "$newer" ]; then echo "FAIL: $(echo "$newer" | wc -l) instructions that x86-64-v2 does not have, as"; echo "$newer" | head -5; exit 1; fi
  echo 'ok   no instruction newer than x86-64-v2'
  # (debian:12 has a qemu for programs whose processors can be chosen, and is itself made for the oldest x86-64)
  exec docker run --rm -v "$PWD:/bode:ro" -v "$bin:/usr/local/bin/bode:ro" --tmpfs /tmp:exec ${ALWAYS+-e} ${ALWAYS+"ALWAYS=$ALWAYS"} debian:12 sh /bode/tools/cputest.sh --there "$@"
fi

shift
{ apt-get update && apt-get install -y qemu-user; } > /tmp/apt 2>&1 || { tail -5 /tmp/apt; echo 'FAIL: no qemu'; exit 1; }
cat > /tmp/ciphers.js <<'J'
const c = require('node:crypto'), bytes = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * i * 7 + (i >> 3)) & 255));
for (const n of c.getHashes()) console.log(n, c.createHash(n, /^shake/i.test(n) ? { outputLength: 32 } : {}).update(bytes).digest('hex'));
for (const n of c.getCiphers()) {
  if (/^des3-?wrap$|3deswrap/i.test(n)) continue; // takes random bytes of its own
  const { keyLength, ivLength = 0, mode } = c.getCipherInfo(n), more = /ccm|ocb/.test(mode) || /poly1305/.test(n) ? { authTagLength: 16 } : {};
  try {
    const x = c.createCipheriv(n, bytes.subarray(1, 1 + keyLength), ivLength ? bytes.subarray(50, 50 + ivLength) : null, more), out = [x.update(bytes.subarray(0, 4096)), x.final()];
    if (x.getAuthTag && /gcm|ccm|ocb|poly1305/.test(n)) out.push(x.getAuthTag());
    console.log(n, c.hash('sha1', Buffer.concat(out)));
  } catch (e) { console.log(n, e.code ?? e.message); }
}
J
bode /tmp/ciphers.js > /tmp/wanted || { echo 'FAIL: hashes and ciphers without emulation'; exit 1; }
[ $# -gt 0 ] || set -- Nehalem
: "${ALWAYS=basic convert strings names_as_bytes text_indexes math wide_numbers data_views regexp_direct half_numbers many_locals product_sums element_sums empty_sums small_bigints large_bigints with_names locals_and_texts jit_plain_calls}"
bad=0
for cpu; do
  echo "== $cpu"
  # (machine code is mapped once here: qemu keeps what it has translated, and does not notice that code changes through another mapping of the same memory. With
  # two of them the tests fail with every processor that it has, the newest too)
  printf '#!/bin/sh\nBODE_JIT="${BODE_JIT:-twinless}" exec qemu-x86_64 -cpu %s /usr/local/bin/bode "$@"\n' "$cpu" > /tmp/old
  chmod +x /tmp/old
  /tmp/old -p '`bode ${process.version} starts`' 2> /tmp/said || { head -5 /tmp/said; echo "FAIL $cpu"; bad=1; continue; }
  bode /bode/tools/smoketest.mjs basic wasm_loops wasm_many half_numbers long_numbers p256 block_ciphers json_texts convert strings names_as_bytes text_indexes \
    buffer_fill fill_bytes math wide_numbers data_views regexp_direct zlib_bytes segmenter_words threads --bin /tmp/old --jobs 4 || bad=1
  BODE_JIT=off bode /bode/tools/smoketest.mjs basic wasm_loops half_numbers --bin /tmp/old || bad=1
  # (everything as machine code at once, so that an instruction that nobody asked the processor for does not stay unseen)
  BODE_JIT=always,twinless bode /bode/tools/smoketest.mjs $ALWAYS --bin /tmp/old --jobs 4 || bad=1
  if /tmp/old /tmp/ciphers.js > /tmp/have 2> /tmp/said && cmp -s /tmp/have /tmp/wanted; then echo "ok   $(wc -l < /tmp/have) hashes and ciphers"
  else head -5 /tmp/said; diff /tmp/have /tmp/wanted | head -10; echo 'FAIL hashes and ciphers'; bad=1; fi
done
exit $bad
