// Runs commands on GitHub's machines (.github/workflows/try.yml), each on one of its own, with a bode built from a pushed branch, and prints what they print.
//   node tools/remote.mjs [--branch NAME] [--bin RUN] [--base RUN] [--needs "node-tests test262 wasm bubblewrap"] [--lines N] [--get DIR] [COMMAND...]
// Without commands it only builds. --bin takes the bode of an earlier run, of this workflow or of tests.yml, and builds nothing; --base puts that of another run
// beside it as ./base/bode, to compare. --show RUN waits for a run that was started before and prints it. --get fetches the binary and what the commands put into out/. It needs `gh`, and ends with 1 if anything failed.
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const o = { branch: '', bin: '', base: '', needs: '', lines: '60', get: '', show: '' }, commands = [];
const a = process.argv.slice(2);
for (let i = 0; i < a.length; i++) {
  if (a[i].startsWith('--') && a[i].slice(2) in o) o[a[i].slice(2)] = a[++i] ?? '';
  else if (a[i].startsWith('--') && commands.length === 0) { console.error(`unknown option ${a[i]}`); process.exit(2); }
  else commands.push(a[i]);
}
// (everybody can read what is run there: a `$PWD` that the shell here has put in tells of this machine)
const told = commands.find((c) => c.includes(os.homedir()));
if (told !== undefined) { console.error(`a command names a folder of this machine, was a $ meant for the other one? ${told.slice(0, 200)}`); process.exit(2); }
/** What a program prints. Tried again a few times if `again`, as the network fails now and then. */
async function out(cmd, args, again = true) {
  for (let times = 1; ; times++) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.status === 0) return r.stdout.trim();
    if (!again || times === 5) { console.error(`${cmd} ${args.slice(0, 3).join(' ')}: ${r.stderr}`); process.exit(2); }
    await sleep(5000 * times);
  }
}
let run = o.show;
if (!run) {
  const branch = o.branch || await out('git', ['branch', '--show-current'], false);
  if (!branch) { console.error('not on a branch: name one with --branch'); process.exit(2); }
  if (!o.bin) {
    const here = spawnSync('git', ['rev-parse', branch], { encoding: 'utf8' }).stdout.trim(), there = (await out('git', ['ls-remote', 'origin', `refs/heads/${branch}`])).split(/\s/)[0];
    if (!there) { console.error(`${branch} is not on GitHub: push it first`); process.exit(2); }
    if (here && here !== there) console.error(`note: GitHub has ${there.slice(0, 8)} as ${branch}, not ${here.slice(0, 8)}`);
  }
  const id = `${Date.now().toString(36)}-${process.pid}`;
  await out('gh', ['workflow', 'run', 'try.yml', '--ref', branch, '-f', `id=${id}`, '-f', `commands=${JSON.stringify(commands)}`, '-f', `binary=${o.bin}`, '-f', `base=${o.base}`, '-f', `needs=${o.needs}`], false);
  for (let i = 0; !run && i < 30; i++) {
    await sleep(5000);
    run = JSON.parse(await out('gh', ['run', 'list', '-w', 'try.yml', '-L', '40', '--json', 'databaseId,displayTitle'])).find((r) => r.displayTitle === `try ${id}`)?.databaseId;
  }
  if (!run) { console.error('the run did not start'); process.exit(2); }
  console.log(`run ${run}`);
}
// (one short question a minute: GitHub lets an account ask 5000 an hour, and others wait too. An answer that does not come is asked for again)
const status = () => spawnSync('gh', ['api', `repos/{owner}/{repo}/actions/runs/${run}`, '-q', '.status'], { encoding: 'utf8' }).stdout.trim();
do await sleep(55000 + Math.random() * 15000); while (status() !== 'completed');
const state = JSON.parse(await out('gh', ['run', 'view', String(run), '--json', 'status,conclusion,jobs']));
const repo = await out('gh', ['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner']);
for (const job of state.jobs) {
  if (job.conclusion === 'skipped' || (job.name === 'build' && job.conclusion === 'success')) continue;
  const log = (await out('gh', ['api', '--allow-escape-sequences', `repos/${repo}/actions/jobs/${job.databaseId}/logs`])).split('\n').map((l) => l.replace(/^\S+Z /, ''));
  // from where the command begins, or all of it if that is another step
  const from = log.findLastIndex((l) => l.startsWith('  COMMAND: ')), end = log.findIndex((l, i) => i > from && (l.startsWith('##[group]Run actions/upload-artifact') || l.startsWith('Post job cleanup')));
  console.log(`\n=== ${job.name}: ${job.conclusion}, ${Math.round((new Date(job.completedAt) - new Date(job.startedAt)) / 1000)} s  ${from < 0 ? '' : log[from].slice(11)}`);
  console.log(log.slice(from < 0 ? 0 : from + 2, end < 0 ? undefined : end).filter((l) => l.trim()).slice(-Number(o.lines)).join('\n'));
}
if (o.get) await out('gh', ['run', 'download', String(run), '-D', o.get]);
console.log(`\n${state.conclusion}: run ${run}`);
process.exitCode = state.conclusion === 'success' ? 0 : 1;
