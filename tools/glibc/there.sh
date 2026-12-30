# What tools/oldtest.sh runs in each container. /tests has the addons of tests/addons in C, built, and what Node says there.
ldd --version 2>&1 | head -1
bode -p '`bode ${process.version} starts`' || exit 1
bad=0
bode tools/smoketest.mjs --bin /usr/local/bin/bode --timeout 60000 || bad=1
for dir in /tests/*/; do
  name=$(basename "$dir")
  (cd "$dir" && bode $(sed -n '1s|^// Flags: ||p' test.js) test.js) > /tmp/said 2>&1
  code=$?
  if [ $code = 0 ] && cmp -s /tmp/said "$dir/wanted"; then echo "ok   $name"; else echo "FAIL $name, exit $code"; diff "$dir/wanted" /tmp/said 2>/dev/null | head -20 || head -20 /tmp/said; bad=1; fi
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
