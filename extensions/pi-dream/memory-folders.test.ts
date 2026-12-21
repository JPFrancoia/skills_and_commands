import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import piDream, { applyReviewBranch, createCandidateSnapshot, initializeMemoryStore } from "./index.ts";
import { git, mergeMaster, publishJob, writeJson } from "./store.mjs";

const temp = mkdtempSync(join(tmpdir(), "dream-folders-"));
const repo = join(temp, "repo");
const memoryRoot = join(repo, "agent", "desktop");
const other = join(repo, "work");
const markdown = (text: string) => `---\ndescription: ${text}\n---\n\n${text}\n`;
const commit = () => {
  git(repo, ["add", "."]);
  git(repo, ["-c", "user.name=Test", "-c", "user.email=test@local", "commit", "-qm", "Test"]);
};

try {
  mkdirSync(memoryRoot, { recursive: true });
  mkdirSync(other);
  git(repo, ["init", "-qb", "main"]);
  writeFileSync(join(other, "same.md"), markdown("Work"));
  writeFileSync(join(memoryRoot, "same.md"), markdown("Desktop"));
  writeFileSync(join(memoryRoot, "old.md"), markdown("Old"));
  commit();
  assert.throws(() => initializeMemoryStore(memoryRoot), /master/);
  assert.equal(git(repo, ["branch", "--show-current"]), "main");
  git(repo, ["branch", "-m", "master"]);

  process.env.PI_DREAM_HOME = join(temp, "jobs-home");
  delete process.env.PI_DREAM_MEMORY_ROOT;
  let memory: Record<string, unknown> = { writeDir: memoryRoot, readDirs: [other, memoryRoot, other] };
  const events = new Map<string, Function>();
  const commands = new Map<string, Function>();
  piDream({
    getSettings: () => ({ dream: { memory, model: "test/model" } }),
    on: (name: string, handler: Function) => events.set(name, handler),
    registerCommand: (name: string, command: { handler: Function }) => commands.set(name, command.handler),
    registerTool() {},
  } as unknown as ExtensionAPI);
  const prompt = () => {
    const sections: Record<string, string> = {};
    events.get("before_agent_start")!({ systemPromptOptions: { sections } }, { cwd: repo });
    return sections["dream-memory"];
  };
  const both = prompt();
  assert.ok(both.includes(`${other}/same.md: Work`));
  assert.ok(both.includes(`${memoryRoot}/same.md: Desktop`));
  assert.equal(both.match(/Accepted memory folder:/g)?.length, 2);
  memory = { writeDir: memoryRoot, readDirs: [other] };
  assert.doesNotMatch(prompt(), /Desktop/);
  let check = "";
  await commands.get("dream-check")!("--all", {
    hasUI: true, cwd: repo, modelRegistry: { find() {} },
    ui: { confirm: (_: string, message: string) => { check = message; return false; } },
  });
  assert.ok(check.includes(`Memory folder: ${memoryRoot}`));
  assert.match(check, /2 accepted file\(s\): old.md, same.md/);
  memory = { writeDir: memoryRoot };
  assert.match(prompt(), /same.md: Desktop/);
  memory = { writeDir: memoryRoot, readDirs: "invalid" };
  assert.throws(prompt, /readDirs/);
  memory = { readDirs: [other] };
  assert.throws(prompt, /writeDir/);

  function proposal(id: string) {
    const jobDir = join(temp, id);
    const candidateRoot = join(jobDir, "candidate");
    const base = createCandidateSnapshot(memoryRoot, candidateRoot);
    writeJson(join(jobDir, "state.json"), {});
    return { id, jobDir, candidateRoot, base, memoryRoot };
  }
  const first = proposal("first");
  assert.deepEqual(Object.keys(first.base.files), ["old.md", "same.md"]);
  assert.ok(!existsSync(join(memoryRoot, ".git")));
  rmSync(join(first.candidateRoot, "old.md"));
  writeFileSync(join(first.candidateRoot, "same.md"), markdown("Changed"));
  writeFileSync(join(first.candidateRoot, "new.md"), markdown("New"));
  const sibling = join(repo, "settings.json");
  writeFileSync(sibling, "{}\n");
  commit();
  writeFileSync(sibling, "local changes\n");
  const tip = publishJob(first);
  assert.equal(git(repo, ["diff", "--name-only", `${tip}^`, tip]),
    "agent/desktop/new.md\nagent/desktop/old.md\nagent/desktop/same.md");
  assert.equal(applyReviewBranch(first), "applied");
  assert.equal(readFileSync(sibling, "utf8"), "local changes\n");
  assert.equal(readFileSync(join(other, "same.md"), "utf8"), markdown("Work"));
  assert.equal(readFileSync(join(memoryRoot, "same.md"), "utf8"), markdown("Changed"));
  git(repo, ["switch", "-qc", "dream/outside"]);
  commit();
  git(repo, ["switch", "-q", "master"]);
  assert.throws(() => applyReviewBranch({ memoryRoot, id: "outside" }), /outside the memory folder/);

  const fast = proposal("fast");
  writeFileSync(join(fast.candidateRoot, "same.md"), markdown("Fast-forward"));
  publishJob(fast);
  assert.equal(applyReviewBranch(fast), "applied");
  assert.equal(readFileSync(join(memoryRoot, "same.md"), "utf8"), markdown("Fast-forward"));

  const second = proposal("second");
  writeFileSync(join(second.candidateRoot, "same.md"), markdown("Proposal"));
  publishJob(second);
  writeFileSync(join(memoryRoot, "same.md"), markdown("Concurrent"));
  commit();
  const result = mergeMaster(memoryRoot, second.id);
  assert.equal(result.status, "conflict");
  assert.deepEqual(result.conflicts, ["same.md"]);
  console.log("Dream memory folder tests passed");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
