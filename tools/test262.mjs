#!/usr/bin/env node
// test262 runner for bode.
//
//   node tools/test262.mjs [paths...] [--jobs N] [--timeout MS] [--bin ./bode]
//                          [--save] [--compare] [--verbose] [--failures]
//                          [--shard I/N] [--out FILE] [--merge FILE...]
//
// paths are relative to third_party/test262/test (default: built-ins language annexB intl402).
// intl402 runs in the whole runtime (tools/test262_host.js), the others in the bare engine.
// --save     writes tests/test262/passing.txt and tests/test262/summary.md
// --compare  reports tests that passed in tests/test262/passing.txt but fail now
// --shard    runs every Nth test; with --out, shards can run side by side and then be combined:
//              node tools/test262.mjs --shard 1/2 --out a.json & node tools/test262.mjs --shard 2/2 --out b.json; wait
//              node tools/test262.mjs --merge a.json b.json --compare --save
// --failures prints each failing test with the first line of its output
import { spawn } from "node:child_process";
import { expectJit } from "./jit_check.mjs";
import { expectSource } from "./lint_src.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// BODE_TEST262 points at a test262 checkout (lets worktrees share one copy).
const T262 = process.env.BODE_TEST262 || path.join(ROOT, "third_party/test262");
const TEST_DIR = path.join(T262, "test");
const HARNESS = path.join(T262, "harness");
const OUT_DIR = path.join(ROOT, "tests/test262");

// Features we deliberately skip (host- or proposal-specific, not planned soon).
const SKIP_FEATURES = new Set([
  "Intl",
  "tail-call-optimization", "IsHTMLDDA", "host-gc-required",
  "Intl.Locale-info",
  "source-phase-imports-module-source", "decorators",
  "import-text", "import-bytes", "legacy-regexp", "Math.sumPrecise",
  "nonextensible-applies-to-private",
  "joint-iteration", "await-dictionary",
]);

// Features that are there with a flag only, as in Node.
const FEATURE_FLAGS = { __proto__: null, "immutable-arraybuffer": ["--js-immutable-arraybuffer"] };

// What intl402 is about.
const INTL_FEATURES = new Set(["Intl", "Intl.Locale-info"]);
const HOST = path.join(ROOT, "tools/test262_host.js");

function parseArgs(argv) {
  const o = { paths: [], shard: null, out: null, merge: [], jobs: os.cpus().length, timeout: 10000, bin: path.join(ROOT, "bode"),
    save: false, compare: false, verbose: false, failures: false, times: 1, seconds: Infinity };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--jobs" || a === "-j") o.jobs = +argv[++i];
    else if (a === "--timeout") o.timeout = +argv[++i];
    else if (a === "--times") o.times = +argv[++i];
    else if (a === "--seconds") o.seconds = +argv[++i];
    else if (a === "--bin") o.bin = path.resolve(argv[++i]);
    else if (a === "--save") o.save = true;
    else if (a === "--compare") o.compare = true;
    else if (a === "--verbose" || a === "-v") o.verbose = true;
    else if (a === "--failures") o.failures = true;
    else if (a === "--shard") o.shard = argv[++i].split("/").map(Number);
    else if (a === "--out") o.out = path.resolve(argv[++i]);
    else if (a === "--merge") { while (argv[i + 1] && !argv[i + 1].startsWith("--")) o.merge.push(path.resolve(argv[++i])); }
    else o.paths.push(a.replace(/^third_party\/test262\/test\//, "").replace(/^test\//, ""));
  }
  if (o.paths.length === 0) o.paths = ["built-ins", "language", "annexB", "intl402"];
  return o;
}

function walk(p, out) {
  const full = path.join(TEST_DIR, p);
  const st = fs.statSync(full);
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(full).sort()) walk(path.join(p, e), out);
  } else if (p.endsWith(".js") && !p.includes("_FIXTURE")) {
    out.push(p);
  }
}

function yamlList(meta, key) {
  const inline = meta.match(new RegExp(`^${key}:\\s*\\[([^\\]]*)\\]`, "m"));
  if (inline) return inline[1].split(",").map(s => s.trim()).filter(Boolean);
  const block = meta.match(new RegExp(`^${key}:\\s*\\n((?:\\s+-.*\\n?)+)`, "m"));
  if (block) return block[1].split("\n").map(s => s.replace(/^\s*-\s*/, "").trim()).filter(Boolean);
  return [];
}

function parseMeta(src) {
  const m = src.match(/\/\*---([\s\S]*?)---\*\//);
  const meta = m ? m[1] : "";
  const neg = meta.match(/^negative:\s*\n\s+phase:\s*(\S+)\s*\n\s+type:\s*(\S+)/m)
    || meta.match(/^negative:\s*\n\s+type:\s*(\S+)\s*\n\s+phase:\s*(\S+)/m);
  let negative = null;
  if (neg) {
    negative = /phase:\s*\S+\s*\n\s+type/.test(neg[0])
      ? { phase: neg[1], type: neg[2] } : { phase: neg[2], type: neg[1] };
  }
  return {
    includes: yamlList(meta, "includes"),
    flags: yamlList(meta, "flags"),
    features: yamlList(meta, "features"),
    negative,
  };
}

const MEM_LIMIT = process.env.BODE_TEST_MEM || 2000000000;
const PRLIMIT = ["/usr/bin/prlimit", "/bin/prlimit"].find(p => fs.existsSync(p));

const harnessCache = new Map();
function harness(name) {
  if (!harnessCache.has(name)) harnessCache.set(name, fs.readFileSync(path.join(HARNESS, name), "utf8"));
  return harnessCache.get(name);
}

function runOne(bin, file, args, timeout) {
  return new Promise(resolve => {
    // Cap each test's address space so a runaway test can't exhaust the machine's memory.
    const cmd = PRLIMIT ? PRLIMIT : bin;
    const own = args[0] === HOST ? [HOST, file] : ["--engine", ...args, file];
    const argv = PRLIMIT ? [`--as=${MEM_LIMIT}`, bin, ...own] : own;
    const child = spawn(cmd, argv, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", done = false;
    const timer = setTimeout(() => { if (!done) child.kill("SIGKILL"); }, timeout);
    child.stdout.on("data", d => { if (out.length < 65536) out += d; });
    child.stderr.on("data", d => { if (err.length < 65536) err += d; });
    child.on("close", (code, signal) => {
      done = true;
      clearTimeout(timer);
      resolve({ code, signal, out, err });
    });
    child.on("error", e => { done = true; clearTimeout(timer); resolve({ code: -1, signal: null, out, err: String(e) }); });
  });
}

function judge(meta, r) {
  const output = r.out + r.err;
  if (r.signal === "SIGKILL") return { ok: false, why: "timeout" };
  if (r.signal) return { ok: false, why: `crash (${r.signal}) ${r.err.trim().slice(0, 1500)}` };
  if (meta.negative) {
    const { phase, type } = meta.negative;
    if (r.code === 0) return { ok: false, why: `expected ${phase} ${type}, but ran to completion` };
    if (phase === "parse") {
      if (/Uncaught /.test(output)) return { ok: false, why: `expected early ${type}, got runtime: ${firstLine(output)}` };
      return output.includes(type) ? { ok: true } : { ok: false, why: `expected ${type}: ${firstLine(output)}` };
    }
    return output.includes(`Uncaught ${type}`) || (phase === "resolution" && output.includes(type))
      ? { ok: true } : { ok: false, why: `expected ${type}: ${firstLine(output)}` };
  }
  if (meta.flags.includes("async")) {
    if (output.includes("Test262:AsyncTestComplete")) return { ok: true };
    return { ok: false, why: firstLine(output) || "async test did not complete" };
  }
  if (r.code !== 0) return { ok: false, why: firstLine(output) || `exit ${r.code}` };
  return { ok: true };
}

function firstLine(s) {
  const l = s.split("\n").find(x => x.trim()) || "";
  return l.length > 200 ? l.slice(0, 200) + "…" : l;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (!o.merge.length && !fs.existsSync(o.bin)) { console.error(`missing ${o.bin}; run 'blood build' first`); process.exit(2); }
  const files = [];
  if (!o.merge.length) { expectSource(); expectJit(o.bin, ["--engine"]); }
  if (!o.merge.length) for (const p of o.paths) walk(p, files);
  if (o.shard) {
    const [k, n] = o.shard;
    if (!(n >= 1 && k >= 1 && k <= n)) { console.error("--shard wants I/N with 1 <= I <= N"); process.exit(2); }
    files.splice(0, files.length, ...files.filter((_, i) => i % n === k - 1));
    // A slice must not overwrite the whole-suite baseline.
    if (o.save) { console.error("--save needs a whole run: use --out per shard, then --merge ... --save"); process.exit(2); }
  }
  // --times N: everything N times, for what goes wrong once in many; what failed once has failed. --seconds N: and no new ones after that time.
  if (o.times > 1) { const once = files.slice(); for (let i = 1; i < o.times; i++) files.push(...once); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bode262-"));
  const results = new Map(); // test path -> {status, why}
  let next = 0, finished = 0;
  const start = Date.now();

  async function work(wid) {
    while (next < files.length && Date.now() - start < o.seconds * 1000) {
      const rel = files[next++];
      if (results.get(rel)?.status === "fail") { finished++; continue; }
      const src = fs.readFileSync(path.join(TEST_DIR, rel), "utf8");
      const meta = parseMeta(src);
      const intl = rel.startsWith("intl402/");
      const skipped = meta.features.find(f => SKIP_FEATURES.has(f) && !(intl && INTL_FEATURES.has(f))) ||
        // these start other agents, or need a main thread that may not block
        (src.includes("$262.agent") || meta.flags.includes("CanBlockIsFalse") ? "agents" : undefined);
      if (skipped) { results.set(rel, { status: "skip", why: skipped }); finished++; continue; }
      const raw = meta.flags.includes("raw");
      const isModule = meta.flags.includes("module");
      let prelude = "";
      if (!raw) {
        const inc = ["assert.js", "sta.js"];
        if (meta.flags.includes("async")) inc.push("doneprintHandle.js");
        for (const i of meta.includes) if (!inc.includes(i)) inc.push(i);
        prelude = inc.map(harness).join("\n") + "\n";
      }
      const variants = [];
      if (isModule || raw) variants.push(false);
      else if (meta.flags.includes("onlyStrict")) variants.push(true);
      else if (meta.flags.includes("noStrict")) variants.push(false);
      else variants.push(false, true);
      const proposals = meta.features.flatMap((f) => FEATURE_FLAGS[f] ?? []);
      let verdict = { ok: true };
      const t0 = performance.now();
      for (const strict of variants) {
        const file = path.join(tmp, `w${wid}.js`);
        const orig = path.join(TEST_DIR, rel);
        let r;
        if (isModule) {
          // The harness runs as a script; the test itself loads from its real path, so relative
          // imports (including self-imports) resolve to the original files.
          fs.writeFileSync(file, prelude);
          r = await runOne(o.bin, orig, [...proposals, "--module", "--prelude", file], o.timeout);
        } else {
          fs.writeFileSync(file, (strict ? '"use strict";\n' : "") + prelude + src);
          // Scripts using import() resolve specifiers against the test's real path.
          r = await runOne(o.bin, file, intl ? [HOST] : src.includes("import") ? [...proposals, "--script-path", orig] : proposals, o.timeout);
        }
        const v = judge(meta, r);
        if (!v.ok) { verdict = { ok: false, why: (variants.length > 1 ? (strict ? "[strict] " : "[sloppy] ") : "") + v.why }; break; }
      }
      results.set(rel, { status: verdict.ok ? "pass" : "fail", why: verdict.why, ms: Math.round(performance.now() - t0) });
      finished++;
      if (o.verbose) console.log(`${verdict.ok ? "PASS" : "FAIL"} ${rel}${verdict.ok ? "" : "  " + verdict.why}`);
      else if (process.stderr.isTTY && finished % 200 === 0) process.stderr.write(`\r${finished}/${files.length}`);
    }
  }
  await Promise.all(Array.from({ length: o.jobs }, (_, i) => work(i)));
  if (o.times > 1) console.log(`${finished} times a test was run`);
  if (o.merge.length) {
    // Refuse a partial set: every shard of the same split must be present exactly once.
    const parts = o.merge.map(f => JSON.parse(fs.readFileSync(f, "utf8")));
    const n = parts[0].shard[1];
    const seen = parts.map(p => p.shard[0]).sort((a, b) => a - b).join();
    const same = parts.every(p => p.shard[1] === n && p.paths.join() === parts[0].paths.join());
    if (!same || seen !== Array.from({ length: n }, (_, i) => i + 1).join()) {
      console.error(`--merge: expected all ${n} shards of one run, got ${seen}`); process.exit(2);
    }
    o.paths = parts[0].paths;
    for (const p of parts) for (const [t, r] of p.results) results.set(t, r);
  }
  if (o.out) fs.writeFileSync(o.out, JSON.stringify({ shard: o.shard || [1, 1], paths: o.paths, results: [...results] }));
  if (process.stderr.isTTY) process.stderr.write("\r");
  fs.rmSync(tmp, { recursive: true, force: true });

  // summary by directory (two levels: e.g. built-ins/Array)
  const groups = new Map();
  let pass = 0, fail = 0, skip = 0;
  for (const [rel, r] of results) {
    const key = rel.split("/").slice(0, 2).join("/");
    if (!groups.has(key)) groups.set(key, { pass: 0, fail: 0, skip: 0 });
    groups.get(key)[r.status]++;
    if (r.status === "pass") pass++; else if (r.status === "fail") fail++; else skip++;
  }
  const pct = (p, t) => t ? (100 * p / t).toFixed(1) : "0.0";
  const lines = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, g]) => `| ${k} | ${g.pass} | ${g.pass + g.fail} | ${pct(g.pass, g.pass + g.fail)}% | ${g.skip} |`);
  const total = pass + fail;
  const secs = ((Date.now() - start) / 1000).toFixed(1);

  if (o.failures) {
    for (const [rel, r] of [...results].sort()) if (r.status === "fail") console.log(`FAIL ${rel}  ${r.why}`);
  }
  if (!o.verbose && groups.size <= 60) {
    for (const [k, g] of [...groups].sort()) console.log(`${k.padEnd(48)} ${String(g.pass).padStart(6)} / ${String(g.pass + g.fail).padEnd(6)} ${pct(g.pass, g.pass + g.fail).padStart(5)}%`);
  }
  console.log(`\npassed ${pass} / ${total} (${pct(pass, total)}%), skipped ${skip}, in ${secs}s`);

  const passingFile = path.join(OUT_DIR, "passing.txt");
  if (o.compare && fs.existsSync(passingFile)) {
    const before = fs.readFileSync(passingFile, "utf8").split("\n").filter(Boolean);
    const regressions = before.filter(t => results.has(t) && results.get(t).status === "fail");
    if (regressions.length) {
      console.log(`\n${regressions.length} regression(s):`);
      for (const t of regressions) console.log(`  ${t}  ${results.get(t).why}`);
      process.exitCode = 1;
    } else {
      console.log("no regressions against tests/test262/passing.txt");
    }
  }
  if (o.save) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const passing = [...results].filter(([, r]) => r.status === "pass").map(([t]) => t).sort();
    fs.writeFileSync(passingFile, passing.join("\n") + "\n");
    const md = [
      "# test262 results", "",
      `Generated by \`node tools/test262.mjs --save\` (${o.paths.join(", ")}).`, "",
      `**${pass} / ${total} passing (${pct(pass, total)}%)**, ${skip} skipped by feature.`, "",
      "| directory | pass | run | % | skipped |", "|---|---:|---:|---:|---:|", ...lines, "",
    ].join("\n");
    fs.writeFileSync(path.join(OUT_DIR, "summary.md"), md);
    console.log(`wrote ${path.relative(ROOT, passingFile)} and summary.md`);
  }
}

main();
