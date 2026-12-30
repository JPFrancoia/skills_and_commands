import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync,
  rmdirSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

export function git(root, args, options = {}) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  }).trimEnd();
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export async function withLock(path, action, timeoutMs = 10_000) {
  mkdirSync(dirname(path), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      mkdirSync(path);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      // shortcut: crashes leave this lock, inspect its owner before manual removal.
      if (Date.now() >= deadline) throw new Error(`Lock timed out: ${path}. Check for an active process before removing a stale lock.`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  try {
    return await action();
  } finally {
    rmdirSync(path);
  }
}

function memoryPath(path) {
  return /\.md$/i.test(path) && !path.includes("\\") &&
    path.split("/").every((part) => part && !part.startsWith("."));
}

export const DESCRIPTION_LIMIT = 150;

/** @returns {{description: string, scope?: string}} */
export function frontMatter(content) {
  const normalized = content.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) throw new Error("The Markdown file needs front matter with a description.");
  const field = (name) => match[1].split("\n")
    .map((line) => line.startsWith(`${name}:`) ? line.slice(name.length + 1).trim() : "")
    .find(Boolean)?.replace(/^['"]|['"]$/g, "");
  const description = field("description");
  if (!description) throw new Error("The Markdown front matter needs a description.");
  const scope = field("scope");
  return scope ? { description, scope } : { description };
}

// True when cwd is the scope folder or inside it. A file without scope matches every cwd.
export function scopeMatches(scope, cwd) {
  if (!scope) return true;
  const folder = resolve(scope === "~" || scope.startsWith("~/") ? join(homedir(), scope.slice(1)) : scope);
  const current = resolve(cwd);
  return current === folder || current.startsWith(`${folder}${sep}`);
}

export function validateMarkdown(content) {
  return frontMatter(content).description;
}

export function memoryFiles(root) {
  const files = [];
  if (!existsSync(root)) return files;
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`The memory path contains a symlink: ${path}`);
      if (entry.isDirectory()) walk(join(dir, entry.name), path);
      else if (entry.isFile() && memoryPath(path)) files.push(path);
    }
  };
  walk(root, "");
  return files.sort();
}

function hash(content) {
  return createHash("sha256").update(content).digest("hex");
}

export function memoryTreeEntries(root, treeish = "refs/heads/master") {
  return git(root, ["ls-tree", "-r", "-z", treeish]).split("\0").filter(Boolean).flatMap((row) => {
    const tab = row.indexOf("\t");
    const [mode, type, object] = row.slice(0, tab).split(" ");
    const path = row.slice(tab + 1);
    return type === "blob" && ["100644", "100755"].includes(mode) && memoryPath(path)
      ? [{ object, path }] : [];
  });
}

/** @returns {{version: 1, baseCommit: string, files: Record<string, string>}} */
export function createSnapshot(root, candidateRoot, treeish = "refs/heads/master") {
  const baseCommit = git(root, ["rev-parse", treeish]);
  mkdirSync(candidateRoot, { recursive: true });
  if (readdirSync(candidateRoot).length) throw new Error("The candidate folder is not empty.");
  const files = {};
  for (const { object, path } of memoryTreeEntries(root, baseCommit)) {
    const content = execFileSync("git", ["-C", root, "cat-file", "blob", object]);
    mkdirSync(dirname(join(candidateRoot, path)), { recursive: true });
    writeFileSync(join(candidateRoot, path), content);
    files[path] = hash(content);
  }
  return { version: 1, baseCommit, files };
}

export function assertMaster(root) {
  if (git(root, ["symbolic-ref", "--short", "HEAD"]) !== "master") {
    throw new Error("The accepted memory repository must stay on master.");
  }
}

export function reviewRef(id) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) throw new Error("The job ID is invalid.");
  return `refs/heads/dream/${id}`;
}

// Commits the candidate files on top of the base tree. The base may be a commit or a tree.
export function commitCandidate(root, jobDir, candidateRoot, base, parents, message) {
  // Unlike normal path arguments, --cacheinfo takes a repository-relative path.
  const prefix = git(root, ["rev-parse", "--show-prefix"]);
  const index = resolve(jobDir, `publish-${randomUUID()}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    git(root, ["read-tree", base.baseCommit], { env });
    const paths = memoryFiles(candidateRoot);
    const removed = Object.keys(base.files).filter((path) => !paths.includes(path));
    for (const path of removed) git(root, ["update-index", "--force-remove", "--", path], { env });
    for (const path of paths) {
      const content = readFileSync(join(candidateRoot, path));
      validateMarkdown(content.toString("utf8"));
      if (hash(content) === base.files[path]) continue;
      const object = git(root, ["hash-object", "-w", "--stdin"], {
        input: content, stdio: ["pipe", "pipe", "pipe"],
      });
      const original = git(root, ["ls-tree", base.baseCommit, "--", path]);
      const mode = original.startsWith("100755 ") ? "100755" : "100644";
      if (original && !/^100(?:644|755) /.test(original)) {
        throw new Error(`The candidate cannot replace a non-file Git entry: ${path}`);
      }
      git(root, ["update-index", "--add", "--cacheinfo", mode, object, prefix + path], { env });
    }
    const tree = git(root, ["write-tree"], { env });
    return git(root, [
      "-c", "user.name=Pi Dream", "-c", "user.email=pi-dream@local",
      "commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent]), "-m", message,
    ]);
  } finally {
    rmSync(index, { force: true });
    rmSync(`${index}.lock`, { force: true });
  }
}

export function publishJob(manifest) {
  const { memoryRoot: root, jobDir, candidateRoot, base } = manifest;
  assertMaster(root);
  const statePath = join(jobDir, "state.json");
  const state = readJson(statePath);
  const ref = reviewRef(manifest.id);
  if (state.publishedCommit) {
    const commit = git(root, ["rev-parse", ref]);
    if (commit !== state.publishedCommit) writeJson(statePath, { ...state, publishedCommit: commit });
    return commit;
  }
  let commit;
  if (manifest.version === 1 && existsSync(join(candidateRoot, ".git"))) {
    git(root, ["fetch", "--quiet", "--no-write-fetch-head", candidateRoot, `HEAD:${ref}`]);
    commit = git(root, ["rev-parse", ref]);
  } else {
    commit = commitCandidate(root, jobDir, candidateRoot, base, [base.baseCommit], `Dream batch ${manifest.id}`);
    git(root, ["update-ref", ref, commit, "0".repeat(commit.length)]);
  }
  writeJson(statePath, { ...state, publishedCommit: commit, branch: ref.slice("refs/heads/".length) });
  return commit;
}

export function isAncestor(root, ancestor, descendant) {
  try {
    git(root, ["merge-base", "--is-ancestor", ancestor, descendant]);
    return true;
  } catch { return false; }
}

// A user may have edited the proposal. Never fast-forward sibling files with it.
function assertMemoryChanges(root, prefix, from, to) {
  if (!prefix) return;
  const paths = git(root, ["diff", "--no-relative", "--no-renames", "--name-only", "-z", from, to, "--"]);
  for (const path of paths.split("\0").filter(Boolean)) {
    if (!path.startsWith(prefix) || !memoryPath(path.slice(prefix.length))) {
      throw new Error(`Dream cannot apply changes outside the memory folder: ${path}`);
    }
  }
}

/**
 * Merges master into the review branch without a checkout.
 * @returns {{status: "fast-forward", commit: string} | {status: "merged", commit: string} |
 *   {status: "conflict", tree: string, conflicts: string[], master: string, tip: string}}
 */
export function mergeMaster(root, id) {
  const ref = reviewRef(id);
  const master = git(root, ["rev-parse", "refs/heads/master"]);
  const tip = git(root, ["rev-parse", ref]);
  const prefix = git(root, ["rev-parse", "--show-prefix"]);
  const base = git(root, ["merge-base", master, tip]);
  assertMemoryChanges(root, prefix, base, tip);
  if (base === master) return { status: "fast-forward", commit: tip };
  let output;
  let conflicted = false;
  try {
    const repository = prefix ? git(root, ["rev-parse", "--show-toplevel"]) : root;
    output = git(repository, ["-c", "merge.conflictStyle=diff3", "merge-tree", "--write-tree", "--name-only", "-z", master, tip]);
  } catch (error) {
    if (error.status !== 1 || typeof error.stdout !== "string") throw error;
    output = error.stdout;
    conflicted = true;
  }
  const lines = output.split("\0");
  const tree = lines[0].trim();
  assertMemoryChanges(root, prefix, master, tree);
  if (!conflicted) {
    const commit = git(root, [
      "-c", "user.name=Pi Dream", "-c", "user.email=pi-dream@local",
      "commit-tree", tree, "-p", master, "-p", tip, "-m", `Merge master into dream/${id}`,
    ]);
    git(root, ["update-ref", ref, commit, tip]);
    return { status: "merged", commit };
  }
  const blank = lines.indexOf("", 1);
  const conflicts = lines.slice(1, blank === -1 ? undefined : blank).map((path) => {
    if (!path.startsWith(prefix)) throw new Error(`Conflict outside the memory folder: ${path}`);
    return path.slice(prefix.length);
  });
  return { status: "conflict", tree, conflicts, master, tip };
}

function assertSelectedChanges(manifest, range) {
  if (!manifest.reviewPaths) return;
  const paths = git(manifest.memoryRoot, ["diff", "--relative", "--no-renames", "--name-only", "-z",
    range, "--", "."]).split("\0").filter(Boolean);
  for (const path of paths) {
    if (!manifest.reviewPaths.includes(path)) {
      throw new Error(`The targeted check changed an unselected file: ${path}`);
    }
  }
}

// The caller holds the shared state lock. No model work runs in this section.
export function applyReviewBranch(manifest, beforeFastForward) {
  assertMaster(manifest.memoryRoot);
  if (git(manifest.memoryRoot, ["status", "--porcelain", "--", "."])) {
    throw new Error("The accepted memory has local changes. Commit or set aside those changes before resuming Dream.");
  }
  assertSelectedChanges(manifest, `refs/heads/master...${reviewRef(manifest.id)}`);
  const result = mergeMaster(manifest.memoryRoot, manifest.id);
  if (result.status === "conflict") return "conflict";
  // A clean Git rename merge can transfer a selected edit to an unselected path.
  assertSelectedChanges(manifest, `refs/heads/master..${result.commit}`);
  beforeFastForward?.(result.commit);
  git(manifest.memoryRoot, ["merge", "--ff-only", result.commit]);
  return "applied";
}

// A published commit is retained even after its temporary branch is deleted.
export function acceptJob(manifest, home) {
  const statePath = join(manifest.jobDir, "state.json");
  const state = readJson(statePath);
  if (state.status === "applied") return { status: "applied" };
  if (!state.publishedCommit) throw new Error("Only a validated, published Dream result can be accepted.");
  let commit;
  if (state.acceptedBase && isAncestor(manifest.memoryRoot, state.publishedCommit, "refs/heads/master")) {
    // The checkout already succeeded. Finish bookkeeping against that exact commit,
    // not a new merge containing batches accepted since the interruption.
    commit = state.publishedCommit;
  } else {
    publishJob(manifest);
    const master = git(manifest.memoryRoot, ["rev-parse", "refs/heads/master"]);
    const result = applyReviewBranch(manifest, (tip) => {
      // A clean concurrent merge creates a new commit. Save its exact identity
      // before changing HEAD, so interruption cannot misattribute the proposal.
      writeJson(statePath, { ...readJson(statePath), acceptedBase: master, publishedCommit: tip });
      commit = tip;
    });
    if (result === "conflict") return { status: "conflict" };
  }
  writeJson(statePath, { ...readJson(statePath), status: "ready", publishedCommit: commit });
  reconcileJobs(home);
  if (readJson(statePath).status !== "applied") {
    throw new Error("The accepted Dream commit could not be recorded. Resume the job to finish acceptance.");
  }
  try {
    git(manifest.memoryRoot, ["update-ref", "-d", reviewRef(manifest.id), commit]);
  } catch {
    const warning = "Accepted memory is valid, but the temporary Dream branch could not be deleted.";
    writeJson(statePath, { ...readJson(statePath), cleanupWarning: warning });
    return { status: "applied", warning };
  }
  return { status: "applied" };
}

export function jobDirectories(home) {
  const root = join(home, "jobs");
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name))
    .filter((path) => existsSync(join(path, "manifest.json")) && existsSync(join(path, "state.json")));
}

export function loadProcessedSessions(path) {
  if (!existsSync(path)) return [];
  const data = readJson(path);
  return Array.isArray(data.processed)
    ? data.processed.filter((value) => typeof value === "string").sort()
    : [];
}

export function markSessionsProcessed(path, sessionIds) {
  const processed = [...new Set([...loadProcessedSessions(path), ...sessionIds])].sort();
  writeJson(path, { version: 1, processed });
}

export function reconcileJobs(home) {
  for (const dir of jobDirectories(home)) {
    const statePath = join(dir, "state.json");
    const state = readJson(statePath);
    if (state.status !== "ready" || !state.publishedCommit) continue;
    const manifest = readJson(join(dir, "manifest.json"));
    const result = (() => {
      try {
        git(manifest.memoryRoot, ["merge-base", "--is-ancestor", state.publishedCommit, "refs/heads/master"]);
        return true;
      } catch { return false; }
    })();
    if (!result) continue;
    markSessionsProcessed(join(home, "state.json"), manifest.sessionIds);
    for (const id of manifest.noteIds ?? []) rmSync(join(home, "inbox", `${id}.json`), { force: true });
    writeJson(statePath, { ...state, status: "applied", updatedAt: new Date().toISOString() });
  }
}

export const NOTE_KINDS = ["fact", "preference", "correction", "procedure", "failure", "stale"];
export const SUBJECT_LIMIT = 80;
export const STATEMENT_LIMIT = 1_000;

function validNote(note) {
  return note && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(note.id ?? "") && NOTE_KINDS.includes(note.kind) &&
    (note.entryId === undefined || (typeof note.entryId === "string" && !!note.entryId.trim())) &&
    typeof note.subject === "string" && note.subject.trim() && note.subject.length <= SUBJECT_LIMIT &&
    typeof note.statement === "string" && note.statement.trim() && note.statement.length <= STATEMENT_LIMIT &&
    (note.memoryPath === undefined || (typeof note.memoryPath === "string" && memoryPath(note.memoryPath))) &&
    (note.cwd === undefined || typeof note.cwd === "string") && typeof note.sessionId === "string";
}

export function writeNote(home, input) {
  const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
  const note = { id, kind: input.kind, subject: input.subject.trim(), statement: input.statement.trim(),
    ...(input.memoryPath ? { memoryPath: input.memoryPath.replace(/^@/, "") } : {}),
    ...(input.cwd ? { cwd: input.cwd } : {}), ...(input.entryId ? { entryId: input.entryId } : {}), sessionId: input.sessionId, createdAt: new Date().toISOString() };
  if (!validNote(note)) throw new Error("The note is invalid. Check kind, subject, statement, and memoryPath.");
  writeJson(join(home, "inbox", `${id}.json`), note);
  return note;
}

// Notes come from dream_note in normal sessions. A note without cwd applies everywhere. Newest first.
export function loadNotes(home, cwd) {
  const dir = join(home, "inbox");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith(".json")).sort().reverse().map((name) => {
    try { return readJson(join(dir, name)); } catch { return undefined; }
  }).filter((note) => validNote(note) && (cwd === undefined || scopeMatches(note.cwd, cwd)));
}

export function availableNotes(home, cwd) {
  const reserved = new Set();
  for (const dir of jobDirectories(home)) {
    const state = readJson(join(dir, "state.json"));
    if (!["queued", "running", "ready"].includes(state.status)) continue;
    for (const id of readJson(join(dir, "manifest.json")).noteIds ?? []) reserved.add(id);
  }
  return loadNotes(home, cwd).filter((note) => !reserved.has(note.id));
}

export function availableSessions(home, sessions) {
  reconcileJobs(home);
  const excluded = new Set(loadProcessedSessions(join(home, "state.json")));
  for (const dir of jobDirectories(home)) {
    const state = readJson(join(dir, "state.json"));
    if (["queued", "running", "ready"].includes(state.status)) {
      readJson(join(dir, "manifest.json")).sessionIds.forEach((id) => excluded.add(id));
    }
  }
  return sessions.filter((session) => !excluded.has(session.id));
}
