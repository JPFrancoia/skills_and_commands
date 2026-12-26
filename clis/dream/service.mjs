import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { loadPiSessionBackend } from "./pi-backend.mjs";
import { resolveMemoryPath } from "./worker-core.mjs";
import {
  git,
  createSnapshot,
  publishJob,
  withLock,
  writeJson as atomicJson,
  assertMaster,
  reviewRef,
  jobDirectories,
  loadProcessedSessions,
  markSessionsProcessed,
  reconcileJobs,
  availableSessions,
  scopeMatches,
  mergeMaster,
  availableNotes,
  isAncestor,
  memoryTreeEntries,
} from "./store.mjs";

import { buildSource, contentText, redactTranscript, sourcesHash, loadSources, parseTranscript } from "./sources.mjs";
import { loadFormatter } from "./format-memory.mjs";
import { buildMemoryIndex, buildNoteIndex } from "./context.mjs";
import { finishedSessions, listHarnessSessions, readHarnessEntries } from "./harness-sessions.mjs";
export { buildMemoryIndex, buildNoteIndex } from "./context.mjs";
export { redactTranscript } from "./sources.mjs";

/**
 * @typedef {{id: string, path: string, cwd: string, created: Date, modified: Date, harness?: string}} Session
 * @typedef {{list: (cwd: string) => Promise<Session[]>, listAll: () => Promise<Session[]>,
 *   readEntries: (path: string) => Array<object> | Promise<Array<object>>}} SessionBackend
 * @typedef {{cwd: string, model?: {provider: string, id: string, api?: string},
 *   findModel?: (provider: string, id: string) => {api?: string} | undefined,
 *   confirm?: (title: string, body: string) => Promise<boolean>,
 *   notify?: (message: string, level: "info" | "warning" | "error") => void,
 *   sessions?: SessionBackend}} OperationInput
 */

const DEFAULT_BATCH = 10;
const MAX_BATCH = 100;
const MAX_NOTES = 100;
const DEFAULT_CONCURRENCY = 10;

// Pi, Claude Code, and Codex sessions share one store. Harness sessions that can still continue stay out.
export async function listSessions(config, cwd, all = false, backend) {
  const inFolder = (folder) => !!folder && scopeMatches(cwd, folder);
  backend ??= await loadPiSessionBackend();
  const pi = all ? (await backend.listAll()).filter((session) => inFolder(session.cwd)) : await backend.list(cwd);
  const other = (await listHarnessSessions(config.dataDir)).filter((session) =>
    all ? inFolder(session.cwd) : resolve(session.cwd) === resolve(cwd),
  );
  const { finished, notices } = await finishedSessions(other, config.t3Database);
  return { sessions: [...pi, ...finished], notices };
}

async function sessionEntries(session, backend) {
  return session.harness
    ? readHarnessEntries(session)
    : (backend ?? (await loadPiSessionBackend())).readEntries(session.path);
}

function gitCommit(cwd, message) {
  execFileSync(
    "git",
    ["-C", cwd, "-c", "user.name=Pi Dream", "-c", "user.email=pi-dream@local", "commit", "-m", message],
    { stdio: "ignore" },
  );
}

export function parseBatchCount(raw, fallback, maximum) {
  if (!raw.trim()) return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new Error("The session count must be a number.");
  return Math.min(Math.max(Number(raw.trim()), 1), maximum);
}

export function parseDreamArgs(raw) {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  const rest = tokens.filter((token) => token !== "--all");
  return { all: rest.length < tokens.length, count: parseBatchCount(rest.join(" "), DEFAULT_BATCH, MAX_BATCH) };
}

const TOOL_ARGUMENT_LIMIT = 500;
const TOOL_RESULT_EDGE = 500;
const TOOL_ERROR_EDGE = 4_000;

export function clipMiddle(text, edge) {
  if (text.length <= edge * 2) return text;
  return `${text.slice(0, edge)}\n[... ${text.length - edge * 2} characters cut ...]\n${text.slice(-edge)}`;
}

export function buildTranscript(input) {
  const lines = [
    "# Pi session evidence",
    "",
    `Session: ${input.sessionId}`,
    `Working directory: ${input.cwd}`,
    `Created: ${input.created}`,
  ];
  for (const entry of input.entries) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (!message || !["user", "assistant", "toolResult"].includes(message.role ?? "")) continue;
    let text = redactTranscript(contentText(message.content, TOOL_ARGUMENT_LIMIT)).trim();
    if (!text) continue;
    let header = `## entry ${entry.id} | ${message.role}`;
    if (message.role === "toolResult") {
      text = clipMiddle(text, message.isError === true ? TOOL_ERROR_EDGE : TOOL_RESULT_EDGE);
      if (typeof message.toolName === "string") header += ` | ${message.toolName}`;
      if (message.isError === true) header += " | error";
    }
    lines.push("", header, text);
  }
  return `${lines.join("\n")}\n`;
}

export function initializeMemoryStore(root) {
  mkdirSync(root, { recursive: true });
  if (!existsSync(join(root, ".git"))) {
    // A shared repository owns its branch, index and initial commit.
    let shared = false;
    try {
      shared = Boolean(git(root, ["rev-parse", "--show-prefix"]));
    } catch {}
    if (shared) {
      assertMaster(root);
      git(root, ["rev-parse", "--verify", "refs/heads/master"]);
      return;
    }
    execFileSync("git", ["init", "-b", "master", root], { stdio: "ignore" });
  }
  let hasHead = true;
  try {
    git(root, ["rev-parse", "--verify", "HEAD"]);
  } catch {
    hasHead = false;
  }
  if (hasHead) {
    const branch = git(root, ["symbolic-ref", "--short", "HEAD"]);
    if (branch === "main") {
      let masterExists = false;
      try {
        git(root, ["rev-parse", "--verify", "refs/heads/master"]);
        masterExists = true;
      } catch {}
      if (masterExists)
        throw new Error("Both main and master exist. Select the accepted master branch before starting Dream.");
      git(root, ["branch", "-m", "master"]);
    }
    assertMaster(root);
    return;
  }
  git(root, ["symbolic-ref", "HEAD", "refs/heads/master"]);
  const readme = join(root, "README.md");
  if (!existsSync(readme)) {
    writeFileSync(
      readme,
      "---\ndescription: Rules for the accepted Pi Dream memory store.\n---\n\n# Pi Dream memory\n\nDream workers store reviewed memory in this repository.\n",
      "utf8",
    );
  }
  git(root, ["add", "."]);
  gitCommit(root, "Initialize Pi Dream memory");
}

export function createCandidateSnapshot(root, candidateRoot) {
  initializeMemoryStore(root);
  return createSnapshot(root, candidateRoot);
}

function selectJob(home, args) {
  const id = args.trim();
  if (!id) return latestJobDir(home);
  reviewRef(id);
  const dir = join(home, "jobs", id);
  if (!existsSync(join(dir, "state.json"))) throw new Error(`The job does not exist: ${id}`);
  return dir;
}

function ensureReviewBranch(jobDir) {
  const manifest = readJob(jobDir, "manifest.json");
  initializeMemoryStore(manifest.memoryRoot);
  publishJob(manifest);
  return readJob(jobDir, "state.json");
}

// Returns "applied", or "conflict" when a worker must resolve the merge first.
export function applyReviewBranch(manifest) {
  assertMaster(manifest.memoryRoot);
  if (git(manifest.memoryRoot, ["status", "--porcelain", "--", "."])) {
    throw new Error("The accepted memory has local changes. Commit or set aside those changes before apply.");
  }
  const result = mergeMaster(manifest.memoryRoot, manifest.id);
  if (result.status === "conflict") return "conflict";
  git(manifest.memoryRoot, ["merge", "--ff-only", result.commit]);
  return "applied";
}

export function latestJobDir(home) {
  const jobsRoot = join(home, "jobs");
  if (!existsSync(jobsRoot)) return null;
  const jobs = readdirSync(jobsRoot)
    .map((name) => join(jobsRoot, name))
    .filter((path) => statSync(path).isDirectory() && existsSync(join(path, "state.json")))
    .sort((a, b) => basename(b).localeCompare(basename(a)));
  return jobs[0] ?? null;
}

export function readJob(jobDir, name) {
  return JSON.parse(readFileSync(join(jobDir, name), "utf8"));
}

function writeState(jobDir, state) {
  atomicJson(join(jobDir, "state.json"), state);
}

function selectModel(config, input, role) {
  const configured = config[role] ?? config.model;
  if (configured !== undefined) {
    if (typeof configured !== "string" || !/^[^/\s]+\/\S+$/.test(configured)) return null;
    const [provider, ...idParts] = configured.split("/");
    const model = input.findModel?.(provider, idParts.join("/"));
    return model?.api === "pi-virtual" ? null : configured;
  }
  if (input.model?.provider && input.model.id && input.model.api !== "pi-virtual") {
    return `${input.model.provider}/${input.model.id}`;
  }
  return null;
}

function selectOrchestratorThinking(config) {
  const level = config.orchestratorThinking;
  if (level === undefined) return "high";
  const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  if (typeof level !== "string" || !levels.includes(level)) {
    throw new Error(`Set orchestratorThinking to one of these levels: ${levels.join(", ")}.`);
  }
  return level;
}

function notify(input, message, level = "info") {
  input.notify?.(message, level);
}

function projectCoverage(home, cwd, sessions) {
  const available = availableSessions(home, sessions).length;
  const acceptedIds = new Set(loadProcessedSessions(join(home, "state.json")));
  const accepted = sessions.filter((session) => acceptedIds.has(session.id)).length;
  const reserved = sessions.length - accepted - available;
  const summary = `Project sessions for ${cwd}: ${accepted} accepted, ${reserved} reserved, ${available} available, ${sessions.length} total.`;
  return sessions.length > 0 && accepted === sessions.length
    ? `${summary}\nAll project sessions are accepted.`
    : summary;
}

async function collectNoteSources(notes, sessions, cwd, home, backend) {
  const byId = new Map(sessions.map((source) => [source.sessionId, source]));
  const listings = new Map();
  backend ??= await loadPiSessionBackend();
  // A note can come from a thread that is still open, so this list has no idle limit.
  let harness;
  const warnings = [];
  for (const note of notes) {
    if (byId.has(note.sessionId)) continue;
    const folder = note.cwd ?? cwd;
    try {
      if (!listings.has(folder)) listings.set(folder, await backend.list(folder));
      const session =
        listings.get(folder).find((item) => item.id === note.sessionId) ??
        (harness ??= await listHarnessSessions(home)).find((item) => item.id === note.sessionId);
      if (!session) throw new Error("Source session is unavailable.");
      byId.set(
        session.id,
        buildSource({
          sessionId: session.id,
          cwd: session.cwd,
          created: session.created.toISOString(),
          entries: await sessionEntries(session, backend),
        }),
      );
    } catch {
      warnings.push(`Note ${note.id}: source session ${note.sessionId} is unavailable.`);
    }
  }
  return { version: 1, sessions: [...byId.values()], warnings };
}

function collectReviewSources(home, root, paths) {
  const sources = new Map();
  const warnings = [];
  const tracked = new Map(paths.map((path) => [path, path]));
  const covered = new Set();
  for (const dir of jobDirectories(home).sort().reverse()) {
    const manifest = readJob(dir, "manifest.json");
    const state = readJob(dir, "state.json");
    if (
      resolve(manifest.memoryRoot) !== resolve(root) ||
      !state.publishedCommit ||
      !isAncestor(root, state.publishedCommit, "refs/heads/master")
    )
      continue;
    const writesPath = join(dir, "writes.jsonl");
    if (!existsSync(writesPath)) continue;
    const writes = readFileSync(writesPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const selected = writes.filter((write) => tracked.has(write.path) || tracked.has(write.sourcePath));
    const ids = new Set();
    for (const write of selected) {
      for (const id of write.sessionIds ?? (write.sessionId ? [write.sessionId] : [])) ids.add(id);
      if (write.sourcePath && tracked.has(write.path)) tracked.set(write.sourcePath, tracked.get(write.path));
    }
    if (!ids.size) continue;
    let archived = [];
    try {
      if (existsSync(join(dir, "sources.json"))) {
        archived = loadSources(join(dir, "sources.json"), manifest.sourcesHash).sessions;
      } else {
        archived = (manifest.transcripts ?? [])
          .filter((item) => ids.has(item.sessionId))
          .map((item) => {
            const path = realpathSync(item.path);
            const rel = relative(realpathSync(dir), path);
            if (rel.startsWith(`..${sep}`) || rel === ".." || resolve(dir, rel) !== path) {
              throw new Error("A historical transcript is outside its job folder.");
            }
            return {
              sessionId: item.sessionId,
              cwd: manifest.cwd,
              createdAt: item.createdAt,
              limited: true,
              entries: parseTranscript(readFileSync(path, "utf8")),
            };
          });
      }
    } catch {
      warnings.push(`Job ${manifest.id}: retained sources are missing or invalid.`);
      continue;
    }
    for (const id of ids) {
      const source = archived.find((item) => item.sessionId === id);
      if (!source) {
        warnings.push(`Job ${manifest.id}: source session ${id} is unavailable.`);
        continue;
      }
      if (!sources.has(id)) sources.set(id, source);
      for (const write of selected) {
        if ((write.sessionIds ?? [write.sessionId]).includes(id)) {
          covered.add(tracked.get(write.path) ?? tracked.get(write.sourcePath));
        }
      }
    }
  }
  for (const path of paths) {
    if (!covered.has(path)) warnings.push(`${path}: no retained source evidence was found.`);
  }
  return { version: 1, sessions: [...sources.values()], warnings };
}

/** @param {import("./context.mjs").DreamConfig} config @param {string} args @param {OperationInput} input */
export async function startCheck(config, args, input) {
  const tokens = args.trim().split(/\s+/).filter(Boolean);
  const all = tokens[0] === "--all";
  if (!tokens.length || (tokens.includes("--all") && (!all || tokens.length !== 1))) {
    throw new Error("Usage: /dream-check --all or /dream-check <file.md> [file.md ...]");
  }
  await loadFormatter();
  const { writeDir: root } = config;
  assertMaster(root);
  const paths = all
    ? memoryTreeEntries(root).map((entry) => entry.path)
    : [...new Set(tokens.map((path) => path.replace(/^@/, "")))];
  if (!paths.length) return notify(input, "No accepted Markdown memory files exist. No job started.");
  for (const path of paths) {
    if (!existsSync(resolveMemoryPath(root, path))) throw new Error(`The memory file does not exist: ${path}`);
  }
  const model = selectModel(config, input, "orchestratorModel");
  if (!model) return notify(input, "Set orchestratorModel or model to a concrete provider/model value.", "error");
  if (!input.confirm) return notify(input, "Dream needs an explicit confirmation callback.", "error");
  const home = config.dataDir;
  const orchestratorThinking = selectOrchestratorThinking(config);
  const sources = collectReviewSources(home, root, paths);
  const approved = await input.confirm(
    "Check Pi Dream memory?",
    [
      `Memory folder: ${root}`,
      `Check ${all ? "all " : ""}${paths.length} accepted file(s): ${paths.join(", ")}.`,
      ...(all ? ["This check includes all projects. It can use more model tokens than a selected-file check."] : []),
      `${sources.sessions.length} retained source session(s), possibly from several projects, and candidate memory will go to orchestrator model ${model} (${orchestratorThinking} reasoning).`,
      "Only selected files can change. New sessions and pending notes will not be processed.",
      "Review the branch before you apply it. Missing sources do not prove that memory is wrong.",
      ...sources.warnings,
    ].join("\n"),
  );
  if (!approved) return;
  await withLock(join(home, ".state-lock"), () => {
    const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
    const jobDir = join(home, "jobs", id);
    const candidateRoot = join(jobDir, "candidate");
    const base = createSnapshot(root, candidateRoot);
    for (const path of paths) {
      if (!(path in base.files)) throw new Error(`The selected file is not in accepted master: ${path}`);
    }
    atomicJson(join(jobDir, "sources.json"), sources);
    const manifest = {
      version: 2,
      id,
      cwd: input.cwd,
      createdAt: new Date().toISOString(),
      model,
      orchestratorModel: model,
      orchestratorThinking,
      concurrency: 1,
      memoryRoot: root,
      candidateRoot,
      jobDir,
      workerExtension: join(dirname(fileURLToPath(import.meta.url)), "worker-extension.ts"),
      extensions: config.extensions,
      sessionIds: [],
      noteIds: [],
      transcripts: [],
      reviewPaths: paths,
      base,
      sourcesHash: sourcesHash(readFileSync(join(jobDir, "sources.json"), "utf8")),
    };
    atomicJson(join(jobDir, "manifest.json"), manifest);
    atomicJson(join(jobDir, "review-progress.json"), {
      reviewedFiles: 0,
      totalFiles: paths.length,
      reviewedPassages: 0,
      totalPassages: 0,
      comparisonCurrent: false,
      complete: false,
    });
    writeState(jobDir, {
      version: 1,
      id,
      status: "queued",
      completed: 0,
      total: 0,
      updatedAt: new Date().toISOString(),
    });
    launchRunner(jobDir, input);
  });
}

/** @param {import("./context.mjs").DreamConfig} config @param {string} args @param {OperationInput} input */
export async function startDream(config, args, input) {
  const { all, count } = parseDreamArgs(args);
  const { writeDir: root } = config;
  await loadFormatter();
  const model = selectModel(config, input, "workerModel");
  const orchestratorModel = selectModel(config, input, "orchestratorModel");
  const orchestratorThinking = selectOrchestratorThinking(config);
  if (!model || !orchestratorModel) {
    notify(
      input,
      "Set workerModel and orchestratorModel, or their model default, to concrete provider/model values.",
      "error",
    );
    return;
  }
  if (!input.confirm) {
    notify(input, "Dream needs an explicit confirmation callback.", "error");
    return;
  }
  const home = config.dataDir;
  // With --all, sessions and notes from sub-folders of the working directory also qualify.
  const inFolder = (cwd) => !!cwd && scopeMatches(input.cwd, cwd);
  const folder = all ? `${input.cwd} and its sub-folders` : input.cwd;
  const backend = input.sessions ?? (await loadPiSessionBackend());
  const { sessions, notices } = await listSessions(config, input.cwd, all, backend);
  const listed = sessions.sort((a, b) => a.modified.getTime() - b.modified.getTime());
  const pendingNotes = () =>
    all
      ? availableNotes(home).filter((note) => scopeMatches(note.cwd, input.cwd) || inFolder(note.cwd))
      : availableNotes(home, input.cwd);
  const { proposed, proposedNotes } = await withLock(join(home, ".state-lock"), () => ({
    proposed: availableSessions(home, listed).slice(0, count),
    proposedNotes: pendingNotes().slice(0, MAX_NOTES),
  }));
  if (!proposed.length && !proposedNotes.length) {
    notify(
      input,
      `No unprocessed, unreserved sessions or notes exist for ${folder}.${notices.map((notice) => `\n${notice}`).join("")}`,
    );
    return;
  }
  const approved = await input.confirm(
    "Start Pi Dream?",
    [
      `${proposed.length} session(s) and ${proposedNotes.length} note(s) from ${folder} will go to worker model ${model}.`,
      `Findings, source messages from selected sessions and notes, and candidate memory will go to orchestrator model ${orchestratorModel} (${orchestratorThinking} reasoning).`,
      `Memory folder: ${root}`,
      `Up to ${DEFAULT_CONCURRENCY} worker(s) will run at once.`,
      ...notices,
    ].join("\n"),
  );
  if (!approved) return;
  const prepared = await Promise.all(
    proposed.map(async (session) => {
      const sourceInput = {
        sessionId: session.id,
        cwd: session.cwd || input.cwd,
        created: session.created.toISOString(),
        entries: await sessionEntries(session, backend),
      };
      return { session, text: buildTranscript(sourceInput), source: buildSource(sourceInput) };
    }),
  );
  const sources = await collectNoteSources(
    proposedNotes,
    prepared.map((item) => item.source),
    input.cwd,
    home,
    backend,
  );
  await withLock(join(home, ".state-lock"), () => {
    const available = new Set(availableSessions(home, proposed).map((session) => session.id));
    const selected = prepared.filter(({ session }) => available.has(session.id));
    const availableNoteIds = new Set(pendingNotes().map((note) => note.id));
    const notes = proposedNotes.filter((note) => availableNoteIds.has(note.id));
    if (!selected.length && !notes.length) {
      notify(input, "Another batch reserved these sessions and notes. No job started.", "warning");
      return;
    }
    const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
    const jobDir = join(home, "jobs", id);
    const transcriptDir = join(jobDir, "transcripts");
    const candidateRoot = join(jobDir, "candidate");
    mkdirSync(transcriptDir, { recursive: true });
    const base = createCandidateSnapshot(root, candidateRoot);
    const transcripts = selected.map(({ session, text }) => {
      const path = join(transcriptDir, `${session.id}.md`);
      writeFileSync(path, text, "utf8");
      return { sessionId: session.id, path, createdAt: session.created.toISOString() };
    });
    if (notes.length) {
      writeFileSync(join(jobDir, "notes.jsonl"), notes.map((note) => `${JSON.stringify(note)}\n`).join(""), "utf8");
    }
    const sourceIds = new Set([...selected.map(({ session }) => session.id), ...notes.map((note) => note.sessionId)]);
    const sourceData = { ...sources, sessions: sources.sessions.filter((source) => sourceIds.has(source.sessionId)) };
    atomicJson(join(jobDir, "sources.json"), sourceData);
    const sourceHash = sourcesHash(readFileSync(join(jobDir, "sources.json"), "utf8"));
    const concurrency = Math.max(1, Math.min(DEFAULT_CONCURRENCY, transcripts.length));
    const manifest = {
      version: 2,
      id,
      cwd: input.cwd,
      createdAt: new Date().toISOString(),
      model,
      orchestratorModel,
      orchestratorThinking,
      concurrency,
      memoryRoot: root,
      candidateRoot,
      jobDir,
      workerExtension: join(dirname(fileURLToPath(import.meta.url)), "worker-extension.ts"),
      // Workers use --no-extensions, so providers from extensions must load explicitly.
      extensions: config.extensions,
      sessionIds: transcripts.map((transcript) => transcript.sessionId),
      noteIds: notes.map((note) => note.id),
      transcripts,
      base,
      sourcesHash: sourceHash,
    };
    atomicJson(join(jobDir, "manifest.json"), manifest);
    writeState(jobDir, {
      version: 1,
      id,
      status: "queued",
      completed: 0,
      total: transcripts.length,
      concurrency,
      runningSessionIds: [],
      updatedAt: new Date().toISOString(),
    });
    launchRunner(jobDir, input);
  });
}

function launchRunner(jobDir, input, mode = "start") {
  const resume = mode === "resume";
  const state = readJob(jobDir, "state.json");
  writeState(jobDir, {
    ...state,
    status: "queued",
    runnerPid: undefined,
    ...(mode === "merge" ? { phase: "merge" } : {}),
    runningSessionIds: [],
    error: undefined,
    updatedAt: new Date().toISOString(),
  });
  const child = spawn(
    process.execPath,
    [
      join(dirname(fileURLToPath(import.meta.url)), "runner.mjs"),
      join(jobDir, "manifest.json"),
      ...(mode === "start" ? [] : [`--${mode}`]),
    ],
    { detached: true, stdio: "ignore" },
  );
  writeState(jobDir, { ...readJob(jobDir, "state.json"), runnerPid: child.pid });
  child.on("error", (error) => {
    const current = readJob(jobDir, "state.json");
    writeState(jobDir, {
      ...current,
      status: "failed",
      runnerPid: undefined,
      error: error.message,
      updatedAt: new Date().toISOString(),
    });
  });
  child.unref();
  notify(
    input,
    mode === "merge"
      ? `master moved. A worker resolves the merge for job ${state.id}. Review with /dream-review and apply with /dream-apply when it is ready.`
      : `Pi Dream job ${state.id} ${resume ? "resumed" : "started"}. Use /dream-status ${state.id}.`,
  );
}

function assertResumable(home, jobDir, ownsRunnerLock = false) {
  const state = readJob(jobDir, "state.json");
  if (!["failed", "queued", "running"].includes(state.status)) {
    throw new Error(`The job is ${state.status} and cannot resume.`);
  }
  if (!ownsRunnerLock && existsSync(join(jobDir, ".runner-lock"))) {
    throw new Error("The runner lock exists. Check for an active process before removing a stale lock.");
  }
  if (state.runnerPid) {
    try {
      process.kill(state.runnerPid, 0);
      throw new Error(`Runner process ${state.runnerPid} is still active.`);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
  const manifest = readJob(jobDir, "manifest.json");
  if (manifest.version !== 2) throw new Error("Only version 2 jobs support resume.");
  const sessions = new Set(manifest.sessionIds);
  const processed = loadProcessedSessions(join(home, "state.json"));
  if (processed.some((id) => sessions.has(id))) {
    throw new Error("This job contains sessions that another job already accepted.");
  }
  for (const otherDir of jobDirectories(home)) {
    if (otherDir === jobDir) continue;
    const otherState = readJob(otherDir, "state.json");
    if (!["queued", "running", "ready"].includes(otherState.status)) continue;
    const other = readJob(otherDir, "manifest.json");
    if (other.sessionIds.some((id) => sessions.has(id))) {
      throw new Error(`Job ${other.id} already reserves sessions from this job.`);
    }
  }
}

/** @param {import("./context.mjs").DreamConfig} config @param {string} args @param {OperationInput} input */
export async function resumeDream(config, args, input) {
  const home = config.dataDir;
  const dir = selectJob(home, args);
  if (!dir) return notify(input, "No Pi Dream job exists.");
  if (!input.confirm) return notify(input, "Dream needs an explicit confirmation callback.", "error");
  await loadFormatter();
  await withLock(join(home, ".state-lock"), () => {
    reconcileJobs(home);
    assertResumable(home, dir);
  });
  const manifest = readJob(dir, "manifest.json");
  const approved = await input.confirm(
    "Resume Pi Dream?",
    [
      `Resume job ${manifest.id} with worker model ${manifest.model}?`,
      `Findings, retained source messages, and candidate memory will go to orchestrator model ${manifest.orchestratorModel ?? manifest.model} (${manifest.orchestratorThinking ?? "high"} reasoning).`,
      "The runner will keep valid completed sessions and send unfinished transcripts to the worker provider again.",
      manifest.reviewPaths?.length
        ? "The runner will validate and reuse saved review work in a separate candidate. Invalid saved work stops resume."
        : "Failed consolidation will restart from a separate candidate.",
      "Accepted memory will not change. Each consolidation attempt has a one-hour limit.",
    ].join("\n"),
  );
  if (!approved) return;
  await withLock(join(home, ".state-lock"), async () => {
    reconcileJobs(home);
    await withLock(
      join(dir, ".runner-lock"),
      () => {
        assertResumable(home, dir, true);
        launchRunner(dir, input, "resume");
      },
      0,
    );
  });
}

function reviewJob(jobDir, input) {
  const manifest = readJob(jobDir, "manifest.json");
  let state = readJob(jobDir, "state.json");
  if (state.status !== "ready") {
    notify(input, `The latest job is ${state.status}.`, "warning");
    return;
  }
  state = ensureReviewBranch(jobDir);
  // Three dots compare the branch with its merge base, so a merged master shows no noise.
  const range = `refs/heads/master...${state.publishedCommit}`;
  const stat = git(manifest.memoryRoot, ["diff", "--stat", range]);
  const diff = git(manifest.memoryRoot, ["diff", range, "--"]);
  const log = git(manifest.memoryRoot, ["log", "--oneline", `refs/heads/master..${state.publishedCommit}`]);
  const writesPath = join(jobDir, "writes.jsonl");
  const writes = existsSync(writesPath)
    ? readFileSync(writesPath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
  // Version 1 records name one session. Version 2 records list the sessions behind their findings.
  const writeRows = writes.map((write) => {
    const sessions = write.sessionIds ?? (write.sessionId ? [write.sessionId] : []);
    const findings = write.findingIds?.length ? write.findingIds.join(", ") : "-";
    return `| ${sessions.length} | ${findings} | ${write.action} | ${write.path} | ${write.evidence.length} | ${write.reason.replaceAll("|", "\\|")} |`;
  });
  const reviewPath = join(jobDir, "diff.md");
  const review = [
    "# Pi Dream review",
    "",
    "## Changes",
    "",
    "```text",
    stat || "No file changes.",
    "```",
    "",
    "## Diff",
    "",
    "```diff",
    diff || "No file changes.",
    "```",
    "",
    "## Batch commits",
    "",
    "```text",
    log || "No commits.",
    "```",
    "",
    ...(manifest.reviewPaths ? ["## Selected files", "", ...manifest.reviewPaths.map((path) => `- ${path}`), ""] : []),
    "## Worker report",
    "",
    existsSync(join(jobDir, "report.md"))
      ? readFileSync(join(jobDir, "report.md"), "utf8")
      : "No worker report was recorded.",
    "",
    "## Evidence records",
    "",
    "Each finding ID refers to one line in findings.jsonl in the job folder.",
    "",
    "| Sessions | Findings | Action | Path | Quotes | Reason |",
    "| ---: | --- | --- | --- | ---: | --- |",
    ...(writeRows.length > 0 ? writeRows : ["| 0 | - | - | - | 0 | No memory writes. |"]),
    "",
  ].join("\n");
  writeFileSync(reviewPath, review, "utf8");
  notify(input, `Review branch: ${state.branch}\nRepository: ${manifest.memoryRoot}\nReview file: ${reviewPath}`);
}

// Read-only. An empty batch still marks its sessions as processed, so the confirmation shows the file count.
function applySummary(jobDir) {
  try {
    const manifest = readJob(jobDir, "manifest.json");
    const names = git(manifest.memoryRoot, ["diff", "--name-only", `refs/heads/master...${reviewRef(manifest.id)}`]);
    if (names) return [`This job changes ${names.split("\n").length} memory file(s).`];
    return [
      `This job changes no memory file. Apply still marks ${manifest.sessionIds.length} session(s) as processed and deletes ${manifest.noteIds?.length ?? 0} note(s) from the inbox.`,
    ];
  } catch {
    return [];
  }
}

export function jobProgress(jobDir, state) {
  const manifest = readJob(jobDir, "manifest.json");
  if (!manifest.reviewPaths) return `${state.completed}/${state.total}`;
  if (!existsSync(join(jobDir, "review-progress.json"))) {
    return `coverage unknown; ${manifest.reviewPaths.length} selected files`;
  }
  const progress = readJob(jobDir, "review-progress.json");
  return `${progress.reviewedFiles}/${progress.totalFiles} files, ${progress.reviewedPassages}/${progress.totalPassages} passages${progress.comparisonCurrent ? "" : ", comparison pending"}`;
}

/** @param {import("./context.mjs").DreamConfig} config @param {string} args @param {OperationInput} input */
export async function statusDream(config, args, input) {
  const home = config.dataDir;

  const id = args.trim();
  const { sessions, notices = [] } = id ? {} : await listSessions(config, input.cwd, false, input.sessions);
  return withLock(join(home, ".state-lock"), () => {
    reconcileJobs(home);
    const dirs = id ? [selectJob(home, id)] : jobDirectories(home);
    if (id && !dirs.length) return notify(input, "No Pi Dream job exists.");
    const rows = dirs.map((dir) => {
      const state = readJob(dir, "state.json");
      return `${state.id}: ${state.status}${state.status === "running" && state.phase ? ` ${state.phase}` : ""} (${jobProgress(dir, state)})${state.branch ? ` ${state.branch}` : ""}${state.runningSessionIds?.length ? `\nRunning ${state.runningSessionIds.length}: ${state.runningSessionIds.join(", ")}` : ""}${state.error ? `\n${state.error}` : ""}`;
    });
    const coverage = sessions ? projectCoverage(home, input.cwd, sessions) : undefined;
    const notes = sessions
      ? `Pending notes for ${input.cwd}: ${availableNotes(home, input.cwd).length} available.`
      : undefined;
    notify(input, [coverage, ...notices, notes, ...rows].filter(Boolean).join("\n"));
  });
}

/** @param {import("./context.mjs").DreamConfig} config @param {string} args @param {OperationInput} input */
export async function reviewDream(config, args, input) {
  const home = config.dataDir;
  return withLock(join(home, ".state-lock"), () => {
    reconcileJobs(home);
    const dir = selectJob(home, args);
    if (!dir) return notify(input, "No Pi Dream job exists.");
    reviewJob(dir, input);
  });
}

/** @param {import("./context.mjs").DreamConfig} config @param {string} args @param {OperationInput} input */
export async function applyDream(config, args, input) {
  const home = config.dataDir;

  const dir = selectJob(home, args);
  if (!dir) return notify(input, "No Pi Dream job exists.");
  if (
    !input.confirm ||
    !(await input.confirm(
      "Apply Pi Dream?",
      [`Apply job ${basename(dir)} to accepted memory?`, ...applySummary(dir)].join("\n"),
    ))
  )
    return;
  await withLock(join(home, ".state-lock"), () => {
    reconcileJobs(home);
    const state = readJob(dir, "state.json");
    if (state.status !== "ready") return notify(input, `The job is ${state.status}.`, "warning");
    ensureReviewBranch(dir);
    const manifest = readJob(dir, "manifest.json");
    if (applyReviewBranch(manifest) === "conflict") {
      launchRunner(dir, input, "merge");
      return;
    }
    const acceptedCommit = git(manifest.memoryRoot, ["rev-parse", "HEAD"]);
    reconcileJobs(home);
    try {
      git(manifest.memoryRoot, ["update-ref", "-d", reviewRef(manifest.id), acceptedCommit]);
    } catch {
      return notify(
        input,
        `Applied Pi Dream job ${manifest.id}, but the review branch could not be deleted.`,
        "warning",
      );
    }
    notify(input, `Applied Pi Dream job ${manifest.id}.`);
  });
}

/** @param {import("./context.mjs").DreamConfig} config @param {string} args @param {OperationInput} input */
export async function discardDream(config, args, input) {
  const home = config.dataDir;

  const dir = selectJob(home, args);
  if (!dir) return notify(input, "No Pi Dream job exists.");
  if (!input.confirm || !(await input.confirm("Discard Pi Dream?", `Discard job ${basename(dir)}?`))) return;
  await withLock(join(home, ".state-lock"), () => {
    reconcileJobs(home);
    const state = readJob(dir, "state.json");
    if (["queued", "running", "applied"].includes(state.status)) {
      return notify(input, `The job is ${state.status} and cannot be discarded.`, "warning");
    }
    const manifest = readJob(dir, "manifest.json");
    if (state.publishedCommit) {
      assertMaster(manifest.memoryRoot);
      // A merge on apply can move the branch past publishedCommit, so delete the current tip.
      const ref = reviewRef(manifest.id);
      git(manifest.memoryRoot, ["update-ref", "-d", ref, git(manifest.memoryRoot, ["rev-parse", ref])]);
    }
    rmSync(manifest.candidateRoot, { recursive: true, force: true });
    writeState(dir, { ...state, status: "discarded", updatedAt: new Date().toISOString() });
    notify(input, `Discarded Pi Dream job ${manifest.id}.`);
  });
}
export const __test__ = {
  applyReviewBranch,
  buildMemoryIndex,
  buildNoteIndex,
  buildTranscript,
  createCandidateSnapshot,
  initializeMemoryStore,
  loadProcessedSessions,
  markSessionsProcessed,
  parseBatchCount,
  parseDreamArgs,
  redactTranscript,
  availableSessions,
  reconcileJobs,
  publishJob,
  selectJob,
  selectModel,
  clipMiddle,
  scopeMatches,
  assertResumable,
  collectReviewSources,
  collectNoteSources,
};
