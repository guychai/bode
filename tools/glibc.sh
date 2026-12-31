#!/bin/sh
# Makes what bode is linked with instead of this system's C library: libraries with nothing but the names and the old versions of tools/glibc/symbols.txt. So the
# binary starts on systems as old as glibc 2.28 (RHEL 8, Debian 10), wherever it was built, and one that would need more is not built at all.
#
#   tools/glibc.sh DIR      then BLOOD_CC=DIR/clang BLOOD_NO_RELR=1 blood build
set -e
from=$(cd "$(dirname "$0")/glibc" && pwd)
mkdir -p "$1"
dir=$(cd "$1" && pwd)
clang=$(command -v clang) || { echo "tools/glibc.sh: bode is linked with clang, which is not installed (README.md, \"Build\")" >&2; exit 1; }
start=start.s names=$from/symbols.txt
if [ "$(uname -m)" = aarch64 ]; then
  # glibc has arm64 since 2.17, which is the oldest version of a name there
  start=start-arm64.s names=$dir/symbols.txt
  awk '$2 ~ /^GLIBC_2\./ { split($2, v, "."); if (v[2] < 17) $2 = "GLIBC_2.17" } { print }' "$from/symbols.txt" > "$names"
  # what the compiler's own library asks there for the atomic instructions of the processor
  echo 'libc.so.6 GLIBC_2.17 __getauxval' >> "$names"
fi
"$clang" -c "$from/$start" -o "$dir/Scrt1.o"
for lib in libc.so.6 libm.so.6 libpthread.so.0 libdl.so.2 libgcc_s.so.1; do
  # each name is a function that does nothing; the versions come from a script for the linker
  awk -v lib="$lib" '$1 == lib { for (i = 3; i <= NF; i++) { kind = $i == "environ" ? "object" : "function"; print ".globl " $i "\n.type " $i ", @" kind "\n.size " $i ", 8\n" $i ": .quad 0" } }' "$names" > "$dir/$lib.s"
  awk -v lib="$lib" '$1 == lib { for (i = 3; i <= NF; i++) of[$2] = of[$2] " " $i ";" } END { for (v in of) print v " { global:" of[v] " };"; print "nothing { local: *; };" }' "$names" > "$dir/$lib.map"
  "$clang" -shared -nostdlib -Wl,-soname,"$lib" -Wl,--version-script,"$dir/$lib.map" "$dir/$lib.s" -o "$dir/${lib%.so.*}.so"
done
# (Blood asks this for the start files and folders of a program, and lets it link where there is no lld)
cat > "$dir/clang.new" <<EOF
#!/bin/sh
case " \$* " in *' -c '*) exec "$clang" "\$@" ;; esac
exec "$clang" -B"$dir" -L"$dir" "\$@"
EOF
chmod +x "$dir/clang.new"
mv "$dir/clang.new" "$dir/clang"
