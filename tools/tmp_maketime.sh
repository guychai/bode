# how long the making of machine code takes: `BODE_JIT=time` of two builds in turns
node tools/packagetest.mjs --list > /dev/null 2>&1
ROOT=$PWD; cd third_party/packages; mkdir -p /tmp/t-base /tmp/t-new
for p in 'node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck --types node suites/enum.ts' programs/webpack.js "$ROOT/tools/profile/large.mjs tsc"; do
  for k in 1 2 3 4 5 6 7; do for b in base new; do
    [ $b = base ] && B=$ROOT/base/bode || B=$ROOT/bode
    TMPDIR=/tmp/t-$b BODE_JIT=time $B $p 2>&1 | grep -a '^made ' | awk -v b="$b" '{n++; t += $3; s += $4} END {printf "%s pieces %d ms %.1f bytes %d\n", b, n, t / 1e6, s}'
  done; done | sort -k1,1 -k5,5n | awk -v p="$p" '{a[$1] = a[$1] " " $5; n[$1] = $3; s[$1] = $7} END {for (b in a) print substr(p, 1, 40), b, "pieces", n[b], "bytes", s[b], "ms", a[b]}'
  echo "made again: $(BODE_JIT=log $ROOT/bode $p 2>&1 | grep -ac 'has to be made')"
done
