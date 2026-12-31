# What tools/oldtest.sh runs in each container. /tests has the addons of tests/addons in C, built, and what Node says there.
ldd --version 2>&1 | head -1
bode -p '`bode ${process.version} starts`' || exit 1
bad=0
# (a test names the C library where Debian has it)
[ -e /lib/x86_64-linux-gnu ] || ln -s ../lib64 /lib/x86_64-linux-gnu
# (and one counts what `yes` writes at once, which was less in old systems)
bode tools/smoketest.mjs $(ls tests/smoke/*.js | sed 's|.*/||; s|\.js$||' | grep -vx children_as_node) --bin /usr/local/bin/bode --timeout 60000 || bad=1
differs='const [a, b] = process.argv.slice(1).map((f) => require("fs").readFileSync(f, "utf8").split("\n")), i = a.findIndex((l, k) => l !== b[k]), at = i < 0 ? a.length : i;
  console.log(`from line ${at + 1} on:\n  ${a.slice(at, at + 12).join("\n  ")}\nwith Node:\n  ${b.slice(at, at + 12).join("\n  ")}`);'
for dir in /tests/*/; do
  name=$(basename "$dir")
  (cd "$dir" && bode $(sed -n '1s|^// Flags: ||p' test.js) test.js) > /tmp/said 2>&1
  code=$?
  # (not every system has cmp and diff)
  if [ $code = 0 ] && [ "$(cat /tmp/said)" = "$(cat "$dir/wanted")" ]; then echo "ok   $name"; else echo "FAIL $name, exit $code"; bode -e "$differs" /tmp/said "$dir/wanted"; bad=1; fi
done
# a folder that a child is to start in: glibc has that since 2.29
bode -e "
  const { spawnSync, spawn } = require('node:child_process'), assert = require('node:assert');
  assert.strictEqual(spawnSync('/bin/pwd', { cwd: '/usr' }).stdout.toString(), '/usr\n');
  assert.strictEqual(spawnSync('sh', ['-c', 'cat; pwd; echo \$A; exit 3'], { cwd: '/usr/bin/..', input: 'in ', env: { ...process.env, A: 'b' } }).stdout.toString().replace('/usr/bin/..', '/usr'), 'in /usr\nb\n');
  assert.strictEqual(spawnSync('/bin/pwd', { cwd: '/nowhere' }).error.code, 'ENOENT');
  assert.strictEqual(spawnSync('/nowhere', { cwd: '/usr' }).error.code, 'ENOENT');
  const child = spawn('sleep', ['100'], { cwd: '/', detached: true, stdio: 'ignore' });
  child.on('exit', (code, signal) => { assert.strictEqual(signal, 'SIGTERM'); console.log('ok   children in folders'); });
  process.kill(-child.pid);
" || bad=1
exit $bad
