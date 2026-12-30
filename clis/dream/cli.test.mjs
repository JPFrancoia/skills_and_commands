import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveConfig } from "./context.mjs";
import { startDream, statusDream } from "./service.mjs";
import { __test__ as runnerTest } from "./runner.mjs";

const packageDir = dirname(fileURLToPath(import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "dream-standalone-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const standalone = join(root, "dream");
  mkdirSync(standalone);
  // No Pi adapter, node_modules, global package path, or formatter dependency is copied.
  for (const name of readdirSync(packageDir).filter((name) => name.endsWith(".mjs") && !name.endsWith(".test.mjs"))) {
    copyFileSync(join(packageDir, name), join(standalone, name));
  }
  const loader = join(root, "no-pi-loader.mjs");
  writeFileSync(loader, `export async function resolve(specifier, context, next) {
    if (/pi-coding-agent|pi-tui|jiti|typebox|prettier/.test(specifier)) throw Object.assign(new Error("Unexpected host import: " + specifier), {code: "ERR_MODULE_NOT_FOUND"});
    return next(specifier, context);
  }`);
  const env = { ...process.env, PATH: "", NODE_PATH: "", HOME: root,
    CLAUDE_CONFIG_DIR: join(root, "claude"), CODEX_HOME: join(root, "codex"), VIBE_HOME: join(root, "vibe") };
  for (const key of ["DREAM_HOME", "DREAM_MEMORY_ROOT", "PI_DREAM_HOME", "PI_DREAM_MEMORY_ROOT", "NODE_OPTIONS", "JITI_ALIAS"]) delete env[key];
  const memory = join(root, "memory");
  mkdirSync(memory);
  writeFileSync(join(memory, "preferences.md"), "---\ndescription: Reply preferences.\n---\n\nUse short replies.\n");
  const home = join(root, "state");
  const config = join(root, "config.json");
  writeFileSync(config, JSON.stringify({ dataDir: home, memory: { writeDir: memory } }));
  const cli = join(standalone, "cli.mjs");
  const run = (args, input = "", path = cli, extraEnv = {}) => spawnSync(process.execPath,
    ["--no-warnings", "--loader", loader, path, ...args], { cwd: root, env: { ...env, ...extraEnv }, input, encoding: "utf8" });
  return { root, standalone, env, memory, home, config, cli, run };
}

test("help, note and hook context work in an isolated package with Pi absent", (t) => {
  const f = fixture(t);
  for (const args of [[], ["help"], ["--help"], ["-h"]]) {
    const help = f.run(args);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage: dream/);
    assert.doesNotMatch(help.stdout, /^  apply\b/m);
    assert.match(help.stdout, /~\/\.local\/share\/dream/);
  }
  assert.equal(existsSync(f.home), false, "help must not initialize storage");
  const removed = f.run(["apply", "--config", f.config, "--yes"]);
  assert.equal(removed.status, 2, removed.stderr);
  assert.match(removed.stderr, /Usage: dream/);
  assert.equal(existsSync(f.home), false, "removed apply must not initialize storage");
  const note = f.run(["note", "--config", f.config, "--session", "session-1", "--kind", "preference", "--subject", "reply style"], "Use short replies.");
  assert.equal(note.status, 0, note.stderr);
  assert.match(note.stdout, /Note .* recorded/);
  const [name] = readdirSync(join(f.home, "inbox"));
  assert.equal(JSON.parse(readFileSync(join(f.home, "inbox", name))).statement, "Use short replies.");
  for (const hook_event_name of ["SessionStart", "session_start"]) {
    const context = f.run(["context", "--config", f.config], JSON.stringify({ cwd: f.root, session_id: "session-1", hook_event_name }));
    assert.equal(context.status, 0, context.stderr);
    const reply = JSON.parse(context.stdout);
    const text = reply.hookSpecificOutput?.additionalContext ?? reply.hook_specific_output.additional_context;
    assert.match(text, /preferences\.md: Reply preferences/);
    assert.match(text, /\[preference\] reply style: Use short replies/);
    assert.ok(text.includes(`--config '${f.config}'`));
  }
  const noConfig = f.run(["note", "--session", "s", "--kind", "fact", "--subject", "test fact"], "A fact.");
  assert.equal(noConfig.status, 1);
  assert.match(noConfig.stderr, /Supply --config/);
  const status = f.run(["status", "--config", f.config]);
  assert.equal(status.status, 1);
  assert.match(status.stderr, /Pi is not on PATH/);
});

test("legacy CLI links forward to the standalone without loading the Pi adapter", (t) => {
  const f = fixture(t);
  const oldCli = fileURLToPath(new URL("../../extensions/pi-dream/cli.mjs", import.meta.url));
  const help = f.run(["help"], "", oldCli);
  assert.equal(help.status, 0, help.stderr);
  const note = f.run(["note", "--config", f.config, "--session", "old-link", "--kind", "fact", "--subject", "compatibility path"], "Old links still record notes.", oldCli);
  assert.equal(note.status, 0, note.stderr);
  assert.equal(readdirSync(join(f.home, "inbox")).length, 1);
});

test("standalone ownership and direct service dispatch do not depend on extension registration", () => {
  const cli = readFileSync(join(packageDir, "cli.mjs"), "utf8");
  assert.doesNotMatch(cli, /registerDream|createJiti|modelRegistry|hasUI|registerCommand|index\.ts/);
  assert.match(cli, /await operation\(config,/);
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json")));
  assert.equal(manifest.name, "dream");
  assert.equal(manifest.bin.dream, "./cli.mjs");
  assert.equal(manifest.dependencies.prettier, "3.8.1");
  const adapter = JSON.parse(readFileSync(new URL("../../extensions/pi-dream/package.json", import.meta.url)));
  assert.equal(adapter.dependencies?.prettier, undefined);
});

test("harness-neutral overrides take precedence and old Pi overrides still work", (t) => {
  const f = fixture(t);
  const legacy = { PI_DREAM_HOME: join(f.root, "legacy-state"), PI_DREAM_MEMORY_ROOT: f.memory };
  const modernMemory = join(f.root, "modern-memory");
  mkdirSync(modernMemory);
  writeFileSync(join(modernMemory, "modern.md"), "---\ndescription: Modern override.\n---\n");
  const modern = { ...legacy, DREAM_HOME: join(f.root, "modern-state"), DREAM_MEMORY_ROOT: modernMemory };
  for (const overrides of [legacy, modern]) {
    const result = f.run(["note", "--config", f.config, "--session", "s", "--kind", "fact", "--subject", "override test"], "An override fact.", f.cli, overrides);
    assert.equal(result.status, 0, result.stderr);
    const home = overrides.DREAM_HOME ?? overrides.PI_DREAM_HOME;
    assert.equal(readdirSync(join(home, "inbox")).length, 1);
    const context = f.run(["context", "--config", f.config], JSON.stringify({ cwd: f.root, session_id: "s" }), f.cli, overrides);
    assert.equal(context.status, 0, context.stderr);
    const text = JSON.parse(context.stdout).hookSpecificOutput.additionalContext;
    assert.ok(text.includes(overrides.DREAM_MEMORY_ROOT ? "modern.md: Modern override" : "preferences.md: Reply preferences"));
  }
  assert.equal(existsSync(f.home), false, "explicit overrides must not create an implicit default store");
});

test("service operations accept callbacks, model and session inputs without a Pi context", async (t) => {
  const f = fixture(t);
  const config = resolveConfig({ dataDir: f.home, memory: { writeDir: f.memory }, model: "test/model" }, f.root);
  const notifications = [];
  let confirmed = false;
  const input = {
    cwd: f.root,
    sessions: {
      list: async () => [{ id: "session-1", path: "unused", cwd: f.root, created: new Date(0), modified: new Date(0) }],
      listAll: async () => assert.fail("Exact project lookup does not need listAll."),
      readEntries: () => assert.fail("Declined batches do not read evidence."),
    },
    confirm: async (_title, body) => { assert.match(body, /1 session\(s\) and 0 note\(s\)/); confirmed = true; return false; },
    notify: (text) => notifications.push(text),
  };
  await startDream(config, "1", input);
  assert.equal(confirmed, true);
  assert.equal(existsSync(join(f.home, "jobs")), false);
  await statusDream(config, "", input);
  assert.match(notifications.at(-1), /0 accepted, 0 reserved, 1 available/);
});

test("worker launch overrides the parent memory root with its isolated candidate", async (t) => {
  const f = fixture(t);
  const worker = join(f.root, "worker.mjs");
  writeFileSync(worker, `#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
readFileSync(0);
assert.equal(process.env.DREAM_MEMORY_ROOT, ${JSON.stringify(f.memory)});
assert.equal(process.env.PI_DREAM_MEMORY_ROOT, process.env.DREAM_MEMORY_ROOT);
console.log(JSON.stringify({type:"agent_end",messages:[{role:"assistant",stopReason:"stop",content:[]}]}));
`, { mode: 0o755 });
  const previous = process.env.DREAM_MEMORY_ROOT;
  process.env.DREAM_MEMORY_ROOT = join(f.root, "accepted-do-not-edit");
  t.after(() => { if (previous === undefined) delete process.env.DREAM_MEMORY_ROOT; else process.env.DREAM_MEMORY_ROOT = previous; });
  const result = await runnerTest.runWorkerProcess({
    manifest: { id: "isolated", candidateRoot: f.memory, jobDir: f.root, workerExtension: "unused.ts", model: "test/model" },
    phase: "extract", label: "isolated", env: {}, prompt: "No model is used.", workerDir: join(f.root, "worker"),
    piBin: worker, timeoutMs: 5_000,
  });
  assert.equal(result.ok, true, result.error);
});
