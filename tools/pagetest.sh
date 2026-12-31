#!/bin/sh
# Does bode for arm64 work where pages have 64 KB, and on the oldest processors with arm64? In an emulated machine with a kernel of Ubuntu for such pages and a Cortex-A72:
# some smoke tests that map memory, protect it or start threads. For Ubuntu on arm64; it takes the kernel and the emulator from the network (as root, into the system).
#
#   tools/pagetest.sh [NAME...]       (BIN=./bode)
cd "$(dirname "$0")/.." || exit
bin=$(realpath "${BIN:-bode}")
[ $# -gt 0 ] || set -- basic deep large_table large_blocks_idle memory_rest_between memory_of_buffers sqlite_two_files sqlite_close_log sqlite_large wasm_loops workers worker_ends worker_queues threads
for name; do [ -e "tests/smoke/$name.js" ] || { echo "no such test: $name"; exit 2; }; done
sudo apt-get update -q > /dev/null && sudo apt-get install -qy qemu-system-arm busybox-static cpio > /dev/null || exit
work=$PWD/target/pagetest
rm -rf "$work" && mkdir -p "$work/kernel" "$work/root" || exit
image=$(apt-cache depends linux-image-generic-64k | sed -n 's/.*Depends: \(linux-image-[0-9].*\)/\1/p' | head -1)
(cd "$work/kernel" && apt-get download -q "$image" > /dev/null && dpkg-deb -x ./*.deb .) || exit
zcat "$work"/kernel/boot/vmlinuz-* > "$work/Image" || exit
cd "$work/root" || exit
mkdir -p bin dev proc sys tmp etc bode/tests lib/aarch64-linux-gnu
cp /bin/busybox bin/ && cp "$bin" bin/bode
for l in ld-linux-aarch64.so.1 libc.so.6 libm.so.6 libpthread.so.0 libdl.so.2 libgcc_s.so.1 libstdc++.so.6; do cp -L "/lib/aarch64-linux-gnu/$l" lib/aarch64-linux-gnu/; done
cp lib/aarch64-linux-gnu/ld-linux-aarch64.so.1 lib/
cp -r ../../../tests/smoke bode/tests/ && cp -r ../../../tools ../../../package.blood bode/
echo 'root:x:0:0:root:/tmp:/bin/sh' > etc/passwd
{
  printf '#!/bin/busybox sh\n/bin/busybox --install -s /bin\nmount -t devtmpfs none /dev; mount -t proc none /proc; mount -t sysfs none /sys; mkdir -p /dev/shm; mount -t tmpfs none /dev/shm\n'
  printf 'export PATH=/bin HOME=/tmp; ip link set lo up; cd /bode; uname -mr; echo "pages of $(getconf PAGESIZE 2>/dev/null || bode -p "process.memoryUsage.rss() %% 65536 === 0 ? 65536 : 0") bytes"\n'
  printf 'bode -p "process.arch + process.version + String.fromCharCode(32) + (process.memoryUsage.rss() >> 20) + String.fromCharCode(32) + (77).toString()"\n'
  for name; do printf 'f=; [ %s != basic ] || f=--engine; bode $f tests/smoke/%s.js > /tmp/said 2>&1; code=$?; echo "%s: exit $code"; [ $code = 0 ] || { head -20 /tmp/said; echo ...; tail -20 /tmp/said; }\n' "$name" "$name" "$name"; done
  printf 'echo ALL-RAN; poweroff -f\n'
} > init
chmod +x init
find . | cpio -o -H newc 2>/dev/null | gzip -1 > ../root.gz
timeout 1500 qemu-system-aarch64 -M virt -cpu cortex-a72 -accel tcg,thread=multi -smp 4 -m 6G -kernel ../Image -initrd ../root.gz -append 'console=ttyAMA0 quiet panic=-1' -nographic -no-reboot < /dev/null | tee ../said
grep -q ALL-RAN ../said && ! grep -q ': exit [1-9]' ../said
