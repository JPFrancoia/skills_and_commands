import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runJob } from "./runner.mjs";
import { __test__ as serviceTest, resumeDream, reviewDream, statusDream } from "./service.mjs";
import { createSnapshot, git, loadProcessedSessions, publishJob, readJson, writeJson, writeNote, withLock } from "./store.mjs";

const markdown = (text) => `---\ndescription: Test memory.\n---\n\n${text}\n`;
const options = { timeoutMs: 5_000, retryDelayMs: 1 };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "dream-auto-apply-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const memoryRoot = join(root, "memory");
  const dataDir = join(root, "data");
  mkdirSync(memoryRoot);
  execFileSync("git", ["init", "-qb", "master", memoryRoot]);
  writeFileSync(join(memoryRoot, "README.md"), markdown("Base."));
  const commit = (message) => {
    git(memoryRoot, ["add", "."]);
    git(memoryRoot, ["-c", "user.name=Test", "-c", "user.email=test@local", "commit", "-qm", message]);
  };
  commit("Base");
  const worker = join(root, "worker.mjs");
  writeFileSync(worker, `#!/usr/bin/env node
import {readFileSync,writeFileSync,appendFileSync,existsSync} from "node:fs";
import {join} from "node:path";
const prompt=readFileSync(0,"utf8");
const job=process.env.PI_DREAM_PARENT_JOB_DIR;
const phase=process.env.PI_DREAM_PHASE;
appendFileSync(join(job,"calls"),phase+"\\n");
if(phase==="merge") {
  // A concurrent state operation must work while the model is running.
  if(existsSync(join(${JSON.stringify(dataDir)},".state-lock"))) throw new Error("Shared lock held during model work");
  if(existsSync(join(job,"fail-merge"))){console.error("Model not found");process.exit(1);}
  writeFileSync(join(process.env.PI_DREAM_MEMORY_ROOT,"README.md"),${JSON.stringify(markdown("Both accepted facts."))});
}
console.log(JSON.stringify({type:"agent_end",messages:[{role:"assistant",stopReason:"stop",content:[]}]}));
`, { mode: 0o755 });
  function job(id, changes, ready = true) {
    const jobDir = join(dataDir, "jobs", id);
    const candidateRoot = join(jobDir, "candidate");
    const base = createSnapshot(memoryRoot, candidateRoot);
    for (const [name, text] of Object.entries(changes ?? {})) writeFileSync(join(candidateRoot, name), markdown(text));
    const note = writeNote(dataDir, { sessionId: id, kind: "fact", subject: "test fact", statement: "Durable test fact.", cwd: root });
    const manifest = { version: 2, id, dataDir, cwd: root, jobDir, memoryRoot, candidateRoot, base,
      model: "test/model", transcripts: [], sessionIds: [id], noteIds: [note.id], workerExtension: "unused.ts" };
    const manifestPath = join(jobDir, "manifest.json");
    writeJson(manifestPath, manifest);
    writeJson(join(jobDir, "state.json"), { id, status: ready ? "ready" : "queued", completed: 0, total: 0 });
    if (ready) publishJob(manifest);
    return { ...manifest, note, manifestPath, state: () => readJson(join(jobDir, "state.json")),
      run: () => runJob(manifestPath, { ...options, piBin: worker, resume: true }) };
  }
  return { root, dataDir, memoryRoot, job, commit };
}

test("completed jobs accept the current branch, consume notes, and retain an audit after branch cleanup", async (t) => {
  const f = fixture(t);
  const j = f.job("edited", { "new.md": "Original finding." });
  // An old ready branch can include corrections; accept and audit the whole batch.
  const original = git(f.memoryRoot, ["rev-parse", "dream/edited"]);
  const tree = git(f.memoryRoot, ["rev-parse", `${original}^{tree}`]);
  const correction = git(f.memoryRoot, ["-c", "user.name=Test", "-c", "user.email=test@local", "commit-tree", tree, "-p", original, "-m", "Correction"]);
  git(f.memoryRoot, ["update-ref", "refs/heads/dream/edited", correction, original]);
  assert.equal((await j.run()).status, "applied");
  assert.equal(git(f.memoryRoot, ["rev-parse", "HEAD"]), correction);
  assert.equal(j.state().publishedCommit, correction);
  assert.equal(j.state().phase, undefined);
  assert.deepEqual(loadProcessedSessions(join(f.dataDir, "state.json")), ["edited"]);
  assert.equal(existsSync(join(f.dataDir, "inbox", `${j.note.id}.json`)), false);
  assert.throws(() => git(f.memoryRoot, ["rev-parse", "refs/heads/dream/edited"]));
  assert.equal(existsSync(j.candidateRoot), true);
  const notices = [];
  await reviewDream({ dataDir: f.dataDir }, j.id, { cwd: f.root, notify: (text) => notices.push(text) });
  assert.match(notices.at(-1), /Accepted commit:/);
  assert.match(readFileSync(join(j.jobDir, "diff.md"), "utf8"), /Original finding/);
  assert.equal((await j.run()).status, "applied", "completed jobs are idempotent");
  assert.equal(existsSync(join(j.jobDir, "calls")), false, "ready acceptance needs no model");
});

test("fresh empty batches still apply automatically and record processed sessions", async (t) => {
  const f = fixture(t);
  const j = f.job("empty", {}, false);
  // No pending note needs consolidation in this synthetic extraction-free job.
  assert.equal((await j.run()).status, "applied");
  assert.equal(j.state().status, "applied");
  assert.deepEqual(loadProcessedSessions(join(f.dataDir, "state.json")), ["empty"]);
  assert.equal(git(f.memoryRoot, ["diff", "--name-only", j.base.baseCommit, "HEAD"]), "");
});

for (const blocked of ["dirty", "wrong branch"]) {
  test(`${blocked} blocks automatic acceptance and resume applies without model work`, async (t) => {
    const f = fixture(t);
    const j = f.job("blocked", { "new.md": "Proposed fact." });
    if (blocked === "dirty") writeFileSync(join(f.memoryRoot, "README.md"), markdown("Local edits."));
    else git(f.memoryRoot, ["checkout", "-qb", "other"]);
    const failed = await j.run();
    assert.equal(failed.status, "failed");
    assert.match(failed.error, /local changes|must stay on master/);
    assert.equal(j.state().phase, "apply");
    assert.equal(existsSync(join(f.dataDir, "inbox", `${j.note.id}.json`)), true);
    assert.equal(git(f.memoryRoot, ["rev-parse", "master"]), j.base.baseCommit);
    assert.equal(existsSync(join(j.jobDir, "calls")), false);
    if (blocked === "dirty") git(f.memoryRoot, ["restore", "README.md"]);
    else git(f.memoryRoot, ["checkout", "master"]);
    assert.equal((await j.run()).status, "applied");
    assert.match(readFileSync(join(f.memoryRoot, "new.md"), "utf8"), /Proposed fact/);
    assert.equal(existsSync(join(j.jobDir, "calls")), false);
  });
}

test("concurrent independent jobs merge and apply without losing either batch", async (t) => {
  const f = fixture(t);
  const a = f.job("one", { "one.md": "One fact." });
  const b = f.job("two", { "two.md": "Two facts." });
  const results = await Promise.all([a.run(), b.run()]);
  assert.deepEqual(results.map((r) => r.status), ["applied", "applied"]);
  for (const path of ["one.md", "two.md"]) assert.equal(existsSync(join(f.memoryRoot, path)), true);
  assert.deepEqual(loadProcessedSessions(join(f.dataDir, "state.json")), ["one", "two"]);
  assert.equal(existsSync(join(a.jobDir, "calls")), false);
  assert.equal(existsSync(join(b.jobDir, "calls")), false);
});

test("conflict workers apply their result immediately, release the shared lock, and resume after failure", async (t) => {
  const f = fixture(t);
  const a = f.job("one", { "README.md": "First fact." });
  const b = f.job("two", { "README.md": "Second fact." });
  assert.equal((await a.run()).status, "applied");
  writeFileSync(join(b.jobDir, "fail-merge"), "");
  assert.equal((await b.run()).status, "failed");
  assert.equal(b.state().phase, "merge");
  assert.match(readFileSync(join(f.memoryRoot, "README.md"), "utf8"), /First fact/);
  await withLock(join(f.dataDir, ".state-lock"), () => {});
  assert.equal(existsSync(join(f.dataDir, "inbox", `${b.note.id}.json`)), true);
  rmSync(join(b.jobDir, "fail-merge"));
  assert.equal((await b.run()).status, "applied");
  assert.match(readFileSync(join(f.memoryRoot, "README.md"), "utf8"), /Both accepted facts/);
  assert.deepEqual(readFileSync(join(b.jobDir, "calls"), "utf8").trim().split("\n"), ["merge", "merge"]);
  assert.deepEqual(loadProcessedSessions(join(f.dataDir, "state.json")), ["one", "two"]);
});


test("obsolete merge mode and unpublished acceptance checkpoints cannot bypass validation", async (t) => {
  for (const corruptPhase of [false, true]) {
    const f = fixture(t);
    const j = f.job("unvalidated", {}, false);
    if (corruptPhase) writeJson(join(j.jobDir, "state.json"), { ...j.state(), phase: "apply" });
    const result = await runJob(j.manifestPath, { ...options, merge: !corruptPhase });
    assert.equal(result.status, "failed");
    assert.match(result.error, /obsolete merge mode|validated, published/);
    assert.equal(git(f.memoryRoot, ["rev-parse", "HEAD"]), j.base.baseCommit);
    assert.deepEqual(loadProcessedSessions(join(f.dataDir, "state.json")), []);
    assert.equal(existsSync(join(f.dataDir, "inbox", `${j.note.id}.json`)), true);
    assert.equal(existsSync(join(j.jobDir, "calls")), false);
  }
});

test("partial tracking after acceptance can resume without losing the original audit base", async (t) => {
  const f = fixture(t);
  const j = f.job("tracking", { "new.md": "Accepted fact." });
  const notePath = join(f.dataDir, "inbox", `${j.note.id}.json`);
  rmSync(notePath);
  mkdirSync(notePath); // Deterministic note-removal failure, even when tests run as root.
  const failed = await j.run();
  assert.equal(failed.status, "failed");
  assert.deepEqual(loadProcessedSessions(join(f.dataDir, "state.json")), [j.id]);
  assert.match(readFileSync(join(f.memoryRoot, "new.md"), "utf8"), /Accepted fact/);
  assert.equal(j.state().phase, "apply");
  serviceTest.assertResumable(f.dataDir, j.jobDir);
  const originalAccepted = j.state().publishedCommit;
  const later = f.job("later", { "later.md": "Later accepted fact." });
  assert.equal((await later.run()).status, "applied");
  const latestMaster = git(f.memoryRoot, ["rev-parse", "HEAD"]);
  rmSync(notePath, { recursive: true });
  assert.equal((await j.run()).status, "applied");
  assert.equal(git(f.memoryRoot, ["rev-parse", "HEAD"]), latestMaster);
  assert.equal(j.state().publishedCommit, originalAccepted);
  const notices = [];
  await reviewDream({ dataDir: f.dataDir }, j.id, { cwd: f.root, notify: (text) => notices.push(text) });
  assert.doesNotMatch(readFileSync(join(j.jobDir, "diff.md"), "utf8"), /Later accepted fact/);
  assert.equal(j.state().acceptedBase, j.base.baseCommit);
  assert.equal(existsSync(join(j.jobDir, "calls")), false);
});

test("confirmed resume accepts a legacy ready job without extraction or consolidation", async (t) => {
  const f = fixture(t);
  const j = f.job("legacy", { "legacy.md": "Legacy accepted fact." }, false);
  const { transcripts, ...legacy } = readJson(j.manifestPath);
  writeJson(j.manifestPath, { ...legacy, version: 1 });
  writeJson(join(j.jobDir, "state.json"), { ...j.state(), status: "ready" });
  let summary = "";
  await resumeDream({ dataDir: f.dataDir }, j.id, { cwd: f.root,
    confirm: async (_title, body) => { summary = body; return false; } });
  assert.match(summary, /automatically updates accepted memory/);
  assert.equal(j.state().status, "ready", "declining resume leaves the job untouched");
  await resumeDream({ dataDir: f.dataDir }, j.id, { cwd: f.root, confirm: async () => true });
  const deadline = Date.now() + 5_000;
  while (["queued", "running"].includes(j.state().status) || existsSync(join(j.jobDir, ".runner-lock"))) {
    if (Date.now() > deadline) assert.fail("Legacy acceptance runner did not finish.");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(j.state().status, "applied", j.state().error);
  assert.match(readFileSync(join(f.memoryRoot, "legacy.md"), "utf8"), /Legacy accepted fact/);
  assert.equal(existsSync(join(j.jobDir, "calls")), false);
});

test("targeted acceptance rejects correction commits outside the selected files", async (t) => {
  const f = fixture(t);
  const j = f.job("selected", { "outside.md": "Unselected branch change." });
  writeJson(j.manifestPath, { ...readJson(j.manifestPath), reviewPaths: ["README.md"] });
  const result = await j.run();
  assert.equal(result.status, "failed");
  assert.match(result.error, /unselected file: outside.md/);
  assert.equal(existsSync(join(f.memoryRoot, "outside.md")), false);
  assert.deepEqual(loadProcessedSessions(join(f.dataDir, "state.json")), []);
  assert.equal(existsSync(join(f.dataDir, "inbox", `${j.note.id}.json`)), true);
});

test("branch cleanup failure leaves valid accepted memory and a visible status warning", async (t) => {
  const f = fixture(t);
  const j = f.job("cleanup", { "new.md": "Accepted fact." });
  const lock = join(f.memoryRoot, ".git", "refs", "heads", "dream", "cleanup.lock");
  writeFileSync(lock, "Active test lock.");
  assert.equal((await j.run()).status, "applied");
  assert.match(j.state().cleanupWarning, /branch could not be deleted/);
  assert.deepEqual(loadProcessedSessions(join(f.dataDir, "state.json")), [j.id]);
  const notices = [];
  await statusDream({ dataDir: f.dataDir }, j.id, { cwd: f.root, notify: (text) => notices.push(text) });
  assert.match(notices.at(-1), /branch could not be deleted/);
  assert.equal(git(f.memoryRoot, ["rev-parse", "dream/cleanup"]), j.state().publishedCommit);
});


test("targeted acceptance rejects clean merges that transfer selected edits to an unselected renamed file", async (t) => {
  const f = fixture(t);
  const paragraphs = Array.from({ length: 30 }, (_, i) => `Stable source line ${i}.`).join("\n");
  writeFileSync(join(f.memoryRoot, "selected.md"), markdown(paragraphs));
  f.commit("Original selected file");
  const j = f.job("rename", { "selected.md": paragraphs.replace("line 15", "corrected line 15") });
  writeJson(j.manifestPath, { ...readJson(j.manifestPath), reviewPaths: ["selected.md"] });
  git(f.memoryRoot, ["mv", "selected.md", "outside.md"]);
  f.commit("Rename selected memory during review");
  const current = git(f.memoryRoot, ["rev-parse", "HEAD"]);
  const result = await j.run();
  assert.equal(result.status, "failed");
  assert.match(result.error, /unselected file: outside.md/);
  assert.equal(git(f.memoryRoot, ["rev-parse", "HEAD"]), current);
  assert.doesNotMatch(readFileSync(join(f.memoryRoot, "outside.md"), "utf8"), /corrected line/);
});


test("a clean concurrent merge checkpoints its exact commit before the fast-forward", async (t) => {
  const f = fixture(t);
  const first = f.job("first", { "first.md": "Intervening accepted fact." });
  const second = f.job("second", { "second.md": "This job's fact." });
  const proposal = second.state().publishedCommit;
  assert.equal((await first.run()).status, "applied");
  const base = git(f.memoryRoot, ["rev-parse", "master"]);
  // Observe the state from Git itself, before the ref transaction fast-forwards master.
  const hook = join(f.memoryRoot, ".git", "hooks", "reference-transaction");
  const checkpoint = join(f.root, "before-ff.json");
  writeFileSync(hook, `#!/bin/sh
if [ "$1" = prepared ] && grep -q ' refs/heads/master$'; then
  cp '${join(second.jobDir, "state.json")}' '${checkpoint}'
fi
exit 0
`, { mode: 0o755 });
  assert.equal((await second.run()).status, "applied");
  const accepted = git(f.memoryRoot, ["rev-parse", "master"]);
  assert.notEqual(accepted, proposal);
  const before = readJson(checkpoint);
  assert.equal(before.publishedCommit, accepted);
  assert.equal(before.acceptedBase, base);
  // Simulate a crash immediately after the checkout but before final tracking.
  git(f.memoryRoot, ["update-ref", "refs/heads/dream/second", accepted]);
  writeJson(join(second.jobDir, "state.json"), { ...before, status: "failed", runnerPid: undefined });
  assert.equal((await second.run()).status, "applied");
  assert.equal(second.state().publishedCommit, accepted);
  assert.equal(git(f.memoryRoot, ["rev-parse", "master"]), accepted);
  assert.throws(() => git(f.memoryRoot, ["rev-parse", "refs/heads/dream/second"]));
  await reviewDream({ dataDir: f.dataDir }, second.id, { cwd: f.root });
  const audit = readFileSync(join(second.jobDir, "diff.md"), "utf8");
  assert.match(audit, /This job's fact/);
  assert.doesNotMatch(audit, /Intervening accepted fact/);
});
