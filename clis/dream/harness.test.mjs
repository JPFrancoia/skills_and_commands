import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { HOOK_CHARACTER_LIMIT, hookContext, loadConfig, projectFolder, recordWorktree } from "./context.mjs";
import { finishedSessions, listHarnessSessions, readHarnessEntries } from "./harness-sessions.mjs";
import { buildSource } from "./sources.mjs";

delete process.env.DREAM_HOME;
delete process.env.DREAM_MEMORY_ROOT;
const temp = realpathSync(mkdtempSync(join(tmpdir(), "dream-harness-")));
const home = join(temp, "dreams");
const memory = join(temp, "memory");
const project = join(temp, "project");
const cli = join(dirname(fileURLToPath(import.meta.url)), "cli.mjs");
Object.assign(process.env, { CLAUDE_CONFIG_DIR: join(temp, "claude"), CODEX_HOME: join(temp, "codex"), VIBE_HOME: join(temp, "vibe"),
  PI_CODING_AGENT_DIR: join(temp, "pi-agent") });
delete process.env.PI_DREAM_HOME;
delete process.env.PI_DREAM_MEMORY_ROOT;
mkdirSync(memory, { recursive: true });
mkdirSync(project);
// A path with a space and a quote checks that the printed command is safe to run.
const configPath = join(temp, "it's a config.json");
const configure = (values, path = configPath) => writeFileSync(path, JSON.stringify(values));
configure({ dataDir: "dreams", memory: { writeDir: "memory" }, model: "test/model" });
after(() => rmSync(temp, { recursive: true, force: true }));

const jsonl = (path, rows, age = 0) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, rows.map((row) => typeof row === "string" ? row : JSON.stringify(row)).join("\n"));
  const time = new Date(Date.now() - age);
  utimesSync(path, time, time);
};
const at = "2026-12-24T10:00:00.000Z";
const claude = (uuid, type, content, extra = {}) => ({ type, uuid, cwd: project, timestamp: at, message: { role: type, content }, ...extra });
const codex = (payload) => ({ timestamp: at, type: "response_item", payload });
const day = 24 * 60 * 60 * 1000;

test("Claude Code sessions keep user, assistant and tool text and drop harness text", async () => {
  const dir = join(temp, "claude", "projects", "-project");
  jsonl(join(dir, "c1.jsonl"), [
    { type: "queue-operation", timestamp: at },
    claude("u0", "user", "Injected file", { isMeta: true }),
    claude("u1", "user", "<system-reminder>Injected memory</system-reminder>\nUse short replies."),
    { type: "attachment", uuid: "x", attachment: { type: "hook_additional_context", content: "Injected hook" } },
    claude("a1", "assistant", [{ type: "thinking", thinking: "secret plan" }, { type: "text", text: "Running." }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }]),
    claude("u2", "user", [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "missing" }], is_error: true }]),
    claude("u2", "user", "duplicate row"),
    claude("s1", "user", "Subagent text", { isSidechain: true }),
    claude("k1", "user", "Compaction summary", { isCompactSummary: true }),
    "{broken",
  ], 2 * day);
  jsonl(join(dir, "c1", "subagents", "agent.jsonl"), [claude("z", "user", "nested")]);
  const [session, ...others] = (await listHarnessSessions(home)).filter((item) => item.harness === "claude");
  assert.equal(others.length, 0);
  assert.deepEqual([session.id, session.cwd, session.created.toISOString()], ["c1", project, at]);
  const source = buildSource({ sessionId: session.id, cwd: session.cwd, created: at, entries: readHarnessEntries(session) });
  assert.deepEqual(source.entries.map(({ entryId, role, text, toolName, isError }) => [entryId, role, text, toolName, isError]), [
    ["u1", "user", "Use short replies.", undefined, undefined],
    ["a1", "assistant", 'Running.\n[tool call Bash] {"command":"ls"}', undefined, undefined],
    ["u2", "toolResult", "missing", "Bash", true],
  ]);
});

test("Codex sessions drop instructions, developer text and subagents", async () => {
  const dir = join(temp, "codex", "sessions", "2026", "12", "24");
  const meta = (id, source) => ({ timestamp: at, type: "session_meta", payload: { id, cwd: project, timestamp: at, source } });
  const kinds = (...content_item_kinds) => ({ internal_chat_message_metadata_passthrough: { content_item_kinds } });
  jsonl(join(dir, "rollout-1.jsonl"), [
    meta("x1", "vscode"),
    codex({ type: "message", id: "d1", role: "developer", content: [{ type: "input_text", text: "Injected hook" }] }),
    codex({ type: "message", id: "m0", role: "user", content: [{ type: "input_text", text: "Instructions" }], ...kinds("agents_md.instructions") }),
    codex({ type: "message", id: "m1", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions\nold format" }] }),
    codex({ type: "message", id: "m2", role: "user", content: [{ type: "input_text", text: "Use make test." }], ...kinds("user.text") }),
    codex({ type: "reasoning", id: "r1", summary: [] }),
    codex({ type: "function_call", id: "f1", call_id: "k1", name: "shell", arguments: '{"cmd":"make test"}' }),
    codex({ type: "function_call_output", call_id: "k1", output: "ok" }),
    codex({ type: "custom_tool_call", id: "f2", call_id: "k2", name: "exec", input: "run()" }),
    codex({ type: "custom_tool_call_output", id: "o2", call_id: "k2", output: [{ type: "input_text", text: "done" }] }),
    codex({ type: "message", id: "a1", role: "assistant", content: [{ type: "output_text", text: "Passed." }] }),
  ]);
  jsonl(join(dir, "rollout-2.jsonl"), [meta("x2", { subagent: { thread_spawn: {} } })]);
  jsonl(join(dir, "rollout-3.jsonl"), ["{broken"]);
  const sessions = (await listHarnessSessions(home)).filter((item) => item.harness === "codex");
  assert.deepEqual(sessions.map((item) => [item.id, item.cwd]), [["x1", project]]);
  const source = buildSource({ sessionId: "x1", cwd: project, created: at, entries: readHarnessEntries(sessions[0]) });
  assert.deepEqual(source.entries.map(({ entryId, role, text, toolName }) => [entryId, role, text, toolName]), [
    ["m2", "user", "Use make test.", undefined],
    ["f1", "assistant", '[tool call shell] {"cmd":"make test"}', undefined],
    ["item-7", "toolResult", "ok", "shell"],
    ["f2", "assistant", '[tool call exec] {"input":"run()"}', undefined],
    ["o2", "toolResult", "done", "exec"],
    ["a1", "assistant", "Passed.", undefined],
  ]);
  // The Claude file is two days old. The Codex file is new and can still continue.
  const { finished, notices } = await finishedSessions(await listHarnessSessions(home));
  assert.deepEqual(finished.map((item) => item.id), ["c1"]);
  assert.deepEqual(notices, ["Sessions not ready yet: 1 changed in the last 24 hours."]);
});

test("Mistral Vibe sessions keep the user request, answers and tool results", async () => {
  const session = (id, rows, meta = {}) => {
    const dir = join(temp, "vibe", "logs", "session", "unified", id);
    mkdirSync(join(dir, "generations", "02"), { recursive: true });
    mkdirSync(join(dir, "chunks"));
    const json = (path, value) => writeFileSync(join(dir, path), JSON.stringify(value));
    json("CURRENT", { generation: "02" });
    json("meta.json", { session_id: id, parent_session_id: null, start_time: at, environment: { working_directory: project }, ...meta });
    json("generations/02/manifest.json", { projection_state: { chunks: rows.map((_, index) => `c${index}`) } });
    rows.forEach((chunk, index) => json(`chunks/c${index}.json`, chunk));
  };
  const createdAt = Date.parse(at);
  const message = (id, role, ...texts) => ({ id, type: "message", role, createdAt, content: texts.map((text) => ({ type: "text", text })) });
  const effect = (id, toolName, state) => ({ id, type: "effect", createdAt, toolCallId: `call-${id}`, detail: { kind: "tool", toolName, input: { path: "a" } }, state });
  session("v1", [[
    message("m1", "user", "<t3_code_instructions>\nRules\n</t3_code_instructions>\n\n<user_request>\nUse tabs.\n</user_request>\n\n<runtime_info>Details</runtime_info>", "# Dream memory\n\nInjected"),
    { id: "r1", type: "reasoning", createdAt, text: "secret plan" },
    message("a1", "assistant", "Reading."),
  ], [
    effect("e1", "file_system.bash", { type: "success", output: { structured_content: { returncode: 2, stdout: "", stderr: "missing" } } }),
    effect("e2", "file_system.read_file", { type: "success", output: { structured_content: { content: "text" } } }),
    message("m2", "user", "Thanks."),
  ]]);
  session("v2", [], { parent_session_id: "v1" });
  const sessions = (await listHarnessSessions(home)).filter((item) => item.harness === "vibe");
  assert.deepEqual(sessions.map((item) => [item.id, item.cwd]), [["v1", project]]);
  const source = buildSource({ sessionId: "v1", cwd: project, created: at, entries: readHarnessEntries(sessions[0]) });
  assert.deepEqual(source.entries.map(({ entryId, role, text, toolName }) => [entryId, role, text, toolName]), [
    ["m1", "user", "Use tabs.", undefined],
    ["a1", "assistant", "Reading.", undefined],
    ["e1", "assistant", '[tool call file_system.bash] {"path":"a"}', undefined],
    ["e1.result", "toolResult", "missing", "file_system.bash"],
    ["e2", "assistant", '[tool call file_system.read_file] {"path":"a"}', undefined],
    ["e2.result", "toolResult", '{"content":"text"}', "file_system.read_file"],
    ["m2", "user", "Thanks.", undefined],
  ]);
  rmSync(join(temp, "vibe"), { recursive: true });
});

test("T3 Code threads decide by their settled state, and an unreadable database falls back to the file age", async () => {
  const path = join(temp, "t3.sqlite");
  const database = new DatabaseSync(path);
  database.exec(`CREATE TABLE orchestration_v2_projection_provider_threads (payload_json TEXT);
    CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, archived_at TEXT, deleted_at TEXT, payload_json TEXT)`);
  const thread = (id, settledOverride, { archived = null, deleted = null, session = id } = {}) => {
    database.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?)").run(`t-${id}`, archived, deleted, JSON.stringify({ settledOverride }));
    database.prepare("INSERT INTO orchestration_v2_projection_provider_threads VALUES (?)").run(JSON.stringify({ appThreadId: `t-${id}`, nativeThreadRef: { nativeId: session } }));
  };
  thread("settled", "settled");
  thread("open", null);
  thread("reopened", "active");
  thread("archived", null, { archived: at });
  thread("deleted", null, { deleted: at });
  // Two threads can share a session. Both must be finished.
  thread("shared-1", "settled", { session: "shared" });
  thread("shared-2", null, { session: "shared" });
  database.close();
  const now = Date.now();
  const session = (id, age) => ({ id, modified: new Date(now - age) });
  const sessions = [session("settled", 0), session("open", 9 * day), session("reopened", 9 * day), session("archived", 0),
    session("deleted", 0), session("shared", 9 * day), session("terminal-old", 2 * day), session("terminal-new", 0)];
  const result = await finishedSessions(sessions, path, now);
  assert.deepEqual(result.finished.map((item) => item.id), ["settled", "archived", "deleted", "terminal-old"]);
  assert.deepEqual(result.notices, ["Sessions not ready yet: 3 with an unsettled T3 Code thread, 1 changed in the last 24 hours."]);

  const broken = join(temp, "changed.sqlite");
  new DatabaseSync(broken).close();
  for (const unreadable of [broken, join(temp, "missing.sqlite")]) {
    const fallback = await finishedSessions(sessions, unreadable, now);
    assert.deepEqual(fallback.finished.map((item) => item.id), ["open", "reopened", "shared", "terminal-old"]);
    assert.match(fallback.notices.at(-1), /Cannot read T3 Code threads from .*idle for 24 hours instead/);
  }
});

test("a worktree maps to its main checkout, also after deletion", async () => {
  const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@local", ...args], { stdio: "ignore" });
  const repo = join(temp, "repo");
  const tree = join(temp, "trees", "branch");
  mkdirSync(join(repo, "sub"), { recursive: true });
  writeFileSync(join(repo, "sub", "a.txt"), "a");
  git(repo, "init", "-qb", "master");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "a");
  git(repo, "worktree", "add", "-q", tree, "-b", "branch");
  assert.equal(projectFolder(join(repo, "sub"), home), join(repo, "sub"));
  assert.equal(projectFolder(join(tree, "sub"), home), join(repo, "sub"));
  assert.equal(projectFolder(project, home), project);
  await recordWorktree(tree, home);
  await recordWorktree(repo, home);
  rmSync(tree, { recursive: true });
  assert.equal(projectFolder(join(tree, "sub"), home), join(repo, "sub"));
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(home, "worktrees.json"), "utf8"))), [tree]);
});

test("the hook lists scoped memory and pending notes, and the printed command records a note", () => {
  writeFileSync(join(memory, "all.md"), "---\ndescription: Everywhere.\n---\n");
  writeFileSync(join(memory, "other.md"), `---\ndescription: Elsewhere.\nscope: ${temp}/other\n---\n`);
  const hook = (cwd) => {
    const result = spawnSync("node", [cli, "context", "--config", configPath], { input: JSON.stringify({ cwd, session_id: "s-1" }), encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).hookSpecificOutput;
  };
  const first = hook(project);
  assert.equal(first.hookEventName, "SessionStart");
  assert.match(first.additionalContext, /all\.md: Everywhere/);
  assert.doesNotMatch(first.additionalContext, /other\.md|Pending memory notes/);

  // Run the exact command that the agent sees, with shell characters in the statement.
  const statement = "It's `safe` to use $HOME and \"quotes\".";
  const command = first.additionalContext.match(/^dream note [\s\S]*?\nNOTE$/m)[0]
    .replace(/^dream/, `node '${cli}'`).replace("<project or tool> <topic>", "shell quoting")
    .replace("One statement of up to 1000 characters.", () => statement);
  const recorded = spawnSync("sh", ["-c", command], { cwd: temp, encoding: "utf8" });
  assert.equal(recorded.status, 0, recorded.stderr);
  const [name] = readdirSync(join(home, "inbox"));
  const note = JSON.parse(readFileSync(join(home, "inbox", name), "utf8"));
  assert.deepEqual([note.sessionId, note.cwd, note.kind, note.statement], ["s-1", project, "preference", statement]);
  assert.ok(hook(project).additionalContext.includes(`[preference] shell quoting: ${statement}`));
  assert.doesNotMatch(hook(memory).additionalContext, /shell quoting/);

  // Mistral Vibe uses snake case. T3 Code runs it with a library folder that Node cannot use.
  const libraries = join(temp, "old-libraries");
  mkdirSync(libraries);
  writeFileSync(join(libraries, "libstdc++.so.6"), "");
  const vibe = spawnSync(cli, ["context", "--config", configPath], { encoding: "utf8", env: { ...process.env, LD_LIBRARY_PATH: libraries },
    input: JSON.stringify({ cwd: project, session_id: "s-2", hook_event_name: "session_start" }) });
  assert.equal(vibe.status, 0, vibe.stderr);
  assert.match(JSON.parse(vibe.stdout).hook_specific_output.additional_context, /^# Dream memory\n[\s\S]*--session s-2/);

  const bad = spawnSync("node", [cli, "context", "--config", configPath], { input: "not json", encoding: "utf8" });
  assert.equal(bad.status, 0);
  assert.match(JSON.parse(bad.stdout).hookSpecificOutput.additionalContext, /unavailable/);
  const invalid = spawnSync("node", [cli, "note", "--session", "s", "--kind", "bad", "--subject", "x"], { input: "y", encoding: "utf8" });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /--kind/);
});

test("each configuration file selects its own folders, and a missing file or option gives a clear error", () => {
  const other = join(temp, "other.json");
  mkdirSync(join(temp, "extra"));
  writeFileSync(join(temp, "extra", "extra.md"), "---\ndescription: Extra folder.\n---\n");
  configure({ dataDir: "other-dreams", memory: { writeDir: "memory", readDirs: ["memory", "extra"] } }, other);
  const context = (...args) => {
    const result = spawnSync("node", [cli, "context", ...args], { input: JSON.stringify({ cwd: project, session_id: "s" }), encoding: "utf8" });
    assert.equal(result.status, 0);
    return JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
  };
  const text = context(`--config=${other}`);
  assert.match(text, /memory\/all\.md: Everywhere/);
  assert.match(text, /extra\/extra\.md: Extra folder/);
  assert.doesNotMatch(text, /Pending memory notes/); // The other data folder has no notes.
  assert.doesNotMatch(context("--config", configPath), /Extra folder/);
  assert.match(context(), /unavailable: Supply --config/);
  assert.match(context("--config", join(temp, "none.json")), /unavailable: Cannot read the Dream configuration/);
  configure({ memory: { writeDir: "memory" } }, other);
  assert.match(context("--config", other), /unavailable: .*other\.json: Set dataDir/);
  configure({ dataDir: "d" }, other);
  assert.match(context("--config", other), /Set memory\.writeDir/);
  assert.equal(spawnSync("node", [cli, "status"], { cwd: project }).status, 1);
});

test("the hook text stays below the harness limit", () => {
  for (let i = 0; i < 150; i += 1) writeFileSync(join(memory, `file-${i}.md`), `---\ndescription: ${"d".repeat(150)}\n---\n`);
  for (let i = 0; i < 80; i += 1) {
    writeFileSync(join(home, "inbox", `n${i}.json`), JSON.stringify({ id: `n${i}`, kind: "fact", subject: "s", statement: "x".repeat(300), sessionId: "s", cwd: project }));
  }
  const text = hookContext({ cwd: project, sessionId: "s", config: loadConfig(configPath), configPath });
  assert.ok(text.length <= HOOK_CHARACTER_LIMIT, String(text.length));
  assert.match(text, /more file\(s\) are not listed/);
  assert.match(text, /more note\(s\) are not listed/);
});

test("a batch from Claude Code needs --yes, then applies automatically and remains reviewable", { skip: spawnSync("which", ["pi"]).status !== 0 }, async () => {
  for (const name of readdirSync(join(home, "inbox"))) rmSync(join(home, "inbox", name));
  rmSync(memory, { recursive: true });
  // This worker stands in for Pi. It succeeds without findings and calls no model.
  const worker = join(temp, "worker.mjs");
  writeFileSync(worker, `#!/usr/bin/env node
import { readFileSync } from "node:fs";
readFileSync(0);
console.log(JSON.stringify({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop" }] }));
`, { mode: 0o755 });
  const dream = (...args) => spawnSync("node", [cli, ...args, "--config", configPath], { cwd: project, encoding: "utf8", env: { ...process.env, PI_DREAM_PI_BIN: worker } });
  const preview = dream("start");
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /1 session\(s\) and 0 note\(s\)[\s\S]*Nothing changed/);
  assert.match(dream("status").stdout, /0 accepted, 0 reserved, 1 available/);
  const started = dream("start", "--yes");
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, /started\. Use dream status/);
  const [id] = readdirSync(join(home, "jobs"));
  const state = () => JSON.parse(readFileSync(join(home, "jobs", id, "state.json"), "utf8"));
  for (let i = 0; i < 200 && ["queued", "running", "ready"].includes(state().status); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(state().status, "applied", state().error);
  assert.match(readFileSync(join(home, "jobs", id, "transcripts", "c1.md"), "utf8"), /Use short replies/);
  assert.match(dream("review").stdout, /Review file: .*diff\.md/);
  assert.equal(execFileSync("git", ["-C", memory, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), state().publishedCommit);
  assert.equal(spawnSync("git", ["-C", memory, "rev-parse", "--verify", `refs/heads/dream/${id}`]).status, 128);
  assert.equal(dream("apply", "--yes").status, 2);
  assert.match(dream("status").stdout, /1 accepted, 0 reserved, 0 available/);
});
