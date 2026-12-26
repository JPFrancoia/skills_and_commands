import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerDream } from "./index.ts";
import { resolveConfig } from "../../clis/dream/context.mjs";
import workerExtension, { appendFinding, applyMemoryEdit, __test__ } from "./worker-extension.ts";
import standaloneWorker, { appendFinding as coreAppendFinding, applyMemoryEdit as coreApplyMemoryEdit } from "../../clis/dream/worker-extension.ts";

const temp = mkdtempSync(join(tmpdir(), "pi-dream-adapter-"));
const overrideKeys = ["DREAM_HOME", "DREAM_MEMORY_ROOT", "PI_DREAM_HOME", "PI_DREAM_MEMORY_ROOT"];
const previous = Object.fromEntries(overrideKeys.map((key) => [key, process.env[key]]));
for (const key of overrideKeys) delete process.env[key];
try {
  const commands = new Map<string, { handler: Function }>();
  const events = new Map<string, Function>();
  const tools = new Map<string, { execute: Function }>();
  const firstHome = join(temp, "first");
  const secondHome = join(temp, "second");
  let values = { dataDir: firstHome, memory: { writeDir: join(temp, "memory") } };
  registerDream({
    on: (name, handler) => events.set(name, handler),
    registerCommand: (name, command) => commands.set(name, command),
    registerTool: (tool) => tools.set(tool.name, tool),
  } as unknown as ExtensionAPI, () => resolveConfig(values, temp));
  assert.deepEqual([...commands.keys()].sort(), ["dream", "dream-apply", "dream-check", "dream-discard", "dream-resume", "dream-review", "dream-status"]);
  assert.deepEqual([...tools.keys()], ["dream_note"]);
  assert.ok(events.has("before_agent_start"));
  const notices: Array<[string, string]> = [];
  await commands.get("dream")!.handler("", {
    cwd: temp, hasUI: true, model: { provider: "virtual", id: "router", api: "pi-virtual" },
    modelRegistry: { find: () => undefined },
    ui: { confirm: async () => assert.fail("A virtual model cannot start a batch."), notify: (message, level) => notices.push([message, level]) },
  });
  assert.match(notices.at(-1)![0], /concrete provider\/model/);
  assert.equal(notices.at(-1)![1], "error");
  // The adapter re-reads the selected config for every command and tool call.
  await commands.get("dream-review")!.handler("", { cwd: temp, hasUI: true, ui: { notify: (message, level) => notices.push([message, level]) } });
  assert.equal(notices.at(-1)![0], "No Pi Dream job exists.");
  for (const dataDir of [firstHome, secondHome]) {
    values = { ...values, dataDir };
    await tools.get("dream_note")!.execute("note-call", { kind: "fact", subject: "adapter test", statement: "The adapter records notes in the selected store." }, undefined, undefined, {
      cwd: temp, sessionManager: { getSessionId: () => "adapter-session", getBranch: () => [] },
    });
    assert.equal(readdirSync(join(dataDir, "inbox")).length, 1);
  }
  // Pi's host session API must work without rediscovering the executable on PATH.
  const sessionEnvironment = ["PATH", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "VIBE_HOME"];
  const savedEnvironment = Object.fromEntries(sessionEnvironment.map((key) => [key, process.env[key]]));
  const originalList = SessionManager.list;
  const originalListAll = SessionManager.listAll;
  const listCalls: string[] = [];
  let listAllCalls = 0;
  try {
    process.env.PATH = "";
    process.env.CLAUDE_CONFIG_DIR = join(temp, "claude");
    process.env.CODEX_HOME = join(temp, "codex");
    process.env.VIBE_HOME = join(temp, "vibe");
    SessionManager.list = async (cwd) => {
      listCalls.push(cwd);
      return [{ id: "host-session" }] as Awaited<ReturnType<typeof SessionManager.list>>;
    };
    try {
      await commands.get("dream-status")!.handler("", {
        cwd: temp, hasUI: true,
        ui: { notify: (message, level) => notices.push([message, level]) },
      });
    } catch (error) {
      console.error(`PATH-empty adapter status failed; host SessionManager.list calls: ${listCalls.length}`);
      throw error;
    }
    assert.deepEqual(listCalls, [temp], "status must call the SessionManager supplied by Pi's host");
    assert.match(notices.at(-1)![0], /0 accepted, 0 reserved, 1 available, 1 total/);
    SessionManager.listAll = async () => {
      listAllCalls += 1;
      return [{ id: "host-all-session", cwd: temp, created: new Date(0), modified: new Date(0) }] as Awaited<ReturnType<typeof SessionManager.listAll>>;
    };
    let confirmation = "";
    await commands.get("dream")!.handler("--all", {
      cwd: temp, hasUI: true, model: { provider: "test", id: "model", api: "test" },
      ui: { confirm: async (_title, body) => { confirmation = body; return false; } },
    });
    assert.equal(listAllCalls, 1, "all-project preview must use the host SessionManager too");
    assert.deepEqual(listCalls, [temp], "all-project preview must not call exact-project list");
    assert.match(confirmation, /1 session\(s\) and 1 note\(s\)/);
  } finally {
    SessionManager.list = originalList;
    SessionManager.listAll = originalListAll;
    for (const [key, value] of Object.entries(savedEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  assert.equal(workerExtension, standaloneWorker, "saved manifest paths load the standalone worker");
  assert.equal(appendFinding, coreAppendFinding);
  assert.equal(applyMemoryEdit, coreApplyMemoryEdit);
  assert.equal(__test__.appendFinding, coreAppendFinding, "legacy named test exports remain available");
  console.log("Pi Dream adapter tests passed");
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(temp, { recursive: true, force: true });
}
