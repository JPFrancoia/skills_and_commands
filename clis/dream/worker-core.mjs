import { createHash } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  withLock,
  frontMatter,
  DESCRIPTION_LIMIT,
  scopeMatches,
  NOTE_KINDS,
  SUBJECT_LIMIT,
  STATEMENT_LIMIT,
  validateMarkdown,
} from "./store.mjs";
import { parseTranscript, validateEvidence } from "./sources.mjs";
import { atomicWrite, formatMarkdown } from "./format-memory.mjs";
import { listMarkdown } from "./context.mjs";
export { SUBJECT_LIMIT, STATEMENT_LIMIT, validateMarkdown } from "./store.mjs";
export const FINDING_KINDS = NOTE_KINDS;
const MISSING = "missing";

export function sha256Text(text) {
  return createHash("sha256").update(text).digest("hex");
}

export function sha256File(path) {
  return sha256Text(readFileSync(path, "utf8"));
}

export function cleanRelativePath(input) {
  const value = input.startsWith("@") ? input.slice(1) : input;
  if (!value || isAbsolute(value) || value.includes("\\")) {
    throw new Error("The path is outside the memory store.");
  }
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error("The path is outside the memory store.");
  }
  if (parts.some((part) => part.startsWith("."))) {
    throw new Error("The path uses a hidden path.");
  }
  if (extname(value).toLowerCase() !== ".md") {
    throw new Error("The memory path must name a Markdown file.");
  }
  return parts.join("/");
}

function rejectSymlinkPath(root, absolutePath) {
  let current = resolve(root);
  const targetRelative = relative(current, absolutePath);
  for (const part of targetRelative.split(sep)) {
    current = join(current, part);
    if (!existsSync(current)) continue;
    if (lstatSync(current).isSymbolicLink()) {
      throw new Error("The memory path contains a symlink.");
    }
  }
}

export function resolveMemoryPath(root, input) {
  const clean = cleanRelativePath(input);
  const rootPath = resolve(root);
  const target = resolve(rootPath, clean);
  const rel = relative(rootPath, target);
  if (!rel || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) {
    throw new Error("The path is outside the memory store.");
  }
  rejectSymlinkPath(rootPath, target);
  return target;
}

function currentHash(path) {
  return existsSync(path) ? sha256File(path) : MISSING;
}

function requireHash(actual, expected, path) {
  if (actual !== expected) {
    throw new Error(`The hash changed for ${path}. Expected ${expected}. Found ${actual}.`);
  }
}

export function appendFinding(context, input) {
  if (!FINDING_KINDS.includes(input.kind)) throw new Error(`The finding kind is invalid: ${input.kind}`);
  const subject = input.subject.trim();
  const statement = input.statement.trim();
  if (!subject || subject.length > SUBJECT_LIMIT) {
    throw new Error(`The subject must have 1 to ${SUBJECT_LIMIT} characters.`);
  }
  if (!statement || statement.length > STATEMENT_LIMIT) {
    throw new Error(`The statement must have 1 to ${STATEMENT_LIMIT} characters.`);
  }
  if (input.memoryPath) resolveMemoryPath(context.memoryRoot, input.memoryPath);
  const evidence = validateEvidence(context.sourceEntries ?? parseTranscript(context.transcript), input.evidence);
  const finding = {
    sessionId: context.sessionId,
    kind: input.kind,
    subject,
    statement,
    ...(input.memoryPath ? { memoryPath: input.memoryPath.replace(/^@/, "") } : {}),
    evidence,
    ...(context.assignId ? { id: `f${readFindings(context.findingsPath).length + 1}` } : {}),
  };
  mkdirSync(dirname(context.findingsPath), { recursive: true });
  appendFileSync(context.findingsPath, `${JSON.stringify(finding)}\n`, "utf8");
  return finding;
}

export function readFindings(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function validateWrittenMarkdown(content, cwd) {
  const { description, scope } = frontMatter(content);
  const body = content.replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "");
  const firstLine = body.split("\n").find((line) => line.trim()) ?? "";
  // A field below the front matter has no effect, so the scope check would not see it.
  if (/^(scope|description):/.test(firstLine.trim())) {
    throw new Error(`The line "${firstLine.trim()}" is below the front matter. Move it between the two --- lines.`);
  }
  if (description.length > DESCRIPTION_LIMIT) {
    throw new Error(`The description is longer than ${DESCRIPTION_LIMIT} characters. Use one short line.`);
  }
  if (scope !== undefined && !scope.startsWith("~/") && !scope.startsWith("/")) {
    throw new Error("The scope must be an absolute path or start with ~/.");
  }
  // A narrower scope would hide the file from the sessions that produced its findings.
  if (scope !== undefined && cwd && !scopeMatches(scope, cwd)) {
    throw new Error(
      `The scope ${scope} does not contain the batch folder ${cwd}. Use that folder or a parent folder, or remove scope.`,
    );
  }
}

export async function applyMemoryEdit(context, input) {
  return withLock(join(context.memoryRoot, ".edit-lock"), async () => {
    if (!input.reason.trim()) throw new Error("The edit reason is required.");
    const byId = new Map(context.findings.map((finding) => [finding.id, finding]));
    const used = [...new Set(input.findingIds ?? [])].map((id) => {
      const finding = byId.get(id);
      if (!finding) throw new Error(`The finding ${id} does not exist.`);
      if (finding.source === "note")
        throw new Error(`The note ${id} is a lead, not evidence. Record a source-backed finding first.`);
      return finding;
    });

    if (
      context.reviewPaths &&
      [input.path, ...(input.destination ? [input.destination] : [])].some(
        (path) => !context.reviewPaths.includes(cleanRelativePath(path)),
      )
    ) {
      throw new Error("A targeted check can edit only its selected memory files.");
    }
    const sourcePath = resolveMemoryPath(context.memoryRoot, input.path);
    const oldHash = currentHash(sourcePath);
    // Models often send "" or "none" for a new file. Both mean the file must not exist.
    const expectedHash = ["", "none"].includes(input.expectedHash.trim().toLowerCase()) ? MISSING : input.expectedHash;
    requireHash(oldHash, expectedHash, input.path);

    let resultPath = input.path;
    let newHash = MISSING;
    if (input.action === "write") {
      if (input.content === undefined) throw new Error("Write operations need content.");
      validateWrittenMarkdown(input.content, context.cwd);
      const formatted = await formatMarkdown(input.content);
      validateWrittenMarkdown(formatted, context.cwd);
      atomicWrite(sourcePath, formatted);
      newHash = sha256File(sourcePath);
    } else if (input.action === "delete") {
      if (oldHash === MISSING) throw new Error(`The memory file does not exist: ${input.path}`);
      unlinkSync(sourcePath);
    } else {
      if (oldHash === MISSING) throw new Error(`The memory file does not exist: ${input.path}`);
      if (!input.destination) throw new Error("Move operations need a destination.");
      const destinationPath = resolveMemoryPath(context.memoryRoot, input.destination);
      const destinationHash = currentHash(destinationPath);
      requireHash(destinationHash, input.expectedDestinationHash ?? MISSING, input.destination);
      mkdirSync(dirname(destinationPath), { recursive: true });
      renameSync(sourcePath, destinationPath);
      resultPath = input.destination;
      newHash = sha256File(destinationPath);
    }

    mkdirSync(context.jobDir, { recursive: true });
    const record = {
      version: 2,
      jobId: context.jobId,
      author: "Pi Dream consolidation",
      time: (context.now ?? (() => new Date().toISOString()))(),
      action: input.action,
      path: resultPath,
      sourcePath: input.action === "move" ? input.path : undefined,
      oldHash,
      newHash,
      reason: input.reason,
      findingIds: used.map((finding) => finding.id),
      sessionIds: [...new Set(used.map((finding) => finding.sessionId))],
      evidence: used.flatMap((finding) => finding.evidence.map((item) => ({ sessionId: finding.sessionId, ...item }))),
    };
    appendFileSync(join(context.jobDir, "writes.jsonl"), `${JSON.stringify(record)}\n`, "utf8");
    return {
      action: input.action,
      path: resultPath,
      sourcePath: record.sourcePath,
      oldHash,
      newHash,
    };
  });
}

export const __test__ = {
  appendFinding,
  applyMemoryEdit,
  readFindings,
  listMarkdown,
  resolveMemoryPath,
  sha256File,
  sha256Text,
  validateMarkdown,
};
