import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { projectFolder } from "./context.mjs";
import { readJson } from "./store.mjs";

// A batch processes a session once. Without a T3 Code thread, only the file age shows that it can continue.
export const IDLE_MS = 24 * 60 * 60 * 1000;

const claudeRoot = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
const codexRoots = () => ["sessions", "archived_sessions"]
  .map((name) => join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), name));

const vibeRoot = () => join(process.env.VIBE_HOME ?? join(homedir(), ".vibe"), "logs", "session", "unified");

function parse(line) {
  try { return JSON.parse(line); } catch { return undefined; }
}

// Reads only until the needed row, because session files can be large.
async function firstRow(path, wanted) {
  const input = createReadStream(path, "utf8");
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      const row = parse(line);
      if (row && wanted(row)) return row;
    }
  } finally {
    lines.close();
    input.destroy();
  }
  return undefined;
}

// Subagent files are in deeper folders, so only the top level of each project counts.
function claudeFiles() {
  const root = claudeRoot();
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .flatMap((entry) => readdirSync(join(root, entry.name))
      .filter((name) => name.endsWith(".jsonl")).map((name) => join(root, entry.name, name)));
}

function codexFiles() {
  return codexRoots().filter((root) => existsSync(root)).flatMap((root) => readdirSync(root, { recursive: true })
    .filter((name) => /(^|\/)rollout-[^/]*\.jsonl$/.test(name)).map((name) => join(root, name)));
}

// Mistral Vibe keeps each session in a folder. It replaces CURRENT each time it saves the session.
function vibeFiles() {
  const root = vibeRoot();
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name, "CURRENT"));
}

async function describe(harness, path, home) {
  const stat = statSync(path);
  if (harness === "vibe") {
    const meta = readJson(join(dirname(path), "meta.json"));
    const cwd = meta.environment?.working_directory;
    if (typeof meta.session_id !== "string" || typeof cwd !== "string" || meta.parent_session_id) return undefined;
    return { harness, id: meta.session_id, path, cwd: projectFolder(cwd, home), created: new Date(meta.start_time), modified: stat.mtime };
  }
  if (harness === "claude") {
    const row = await firstRow(path, (item) => typeof item.cwd === "string" && ["user", "assistant"].includes(item.type));
    if (!row) return undefined;
    return { harness, id: basename(path, ".jsonl"), path, cwd: projectFolder(row.cwd, home), created: new Date(row.timestamp), modified: stat.mtime };
  }
  const row = await firstRow(path, () => true);
  const meta = row?.type === "session_meta" ? row.payload : undefined;
  // A subagent records an object as its source. Its parent session reports the result.
  if (!meta || typeof meta.id !== "string" || typeof meta.cwd !== "string" || typeof meta.source === "object") return undefined;
  return { harness, id: meta.id, path, cwd: projectFolder(meta.cwd, home), created: new Date(meta.timestamp ?? row.timestamp), modified: stat.mtime };
}

/** @param {string} home Dream data folder, which records deleted worktrees
 * @returns {Promise<Array<{harness: string, id: string, path: string, cwd: string, created: Date, modified: Date}>>} */
export async function listHarnessSessions(home) {
  const files = [...claudeFiles().map((path) => ["claude", path]), ...codexFiles().map((path) => ["codex", path]),
    ...vibeFiles().map((path) => ["vibe", path])];
  const sessions = [];
  for (const [harness, path] of files) {
    try {
      const session = await describe(harness, path, home);
      if (session) sessions.push(session);
    } catch {
      continue; // One unreadable file must not stop the batch.
    }
  }
  return sessions;
}

/**
 * Reads from T3 Code's private database which sessions have a thread, and whether that thread is finished.
 * @param {string} path
 * @returns {Promise<Map<string, boolean>>} session ID to finished state
 */
async function t3Threads(path) {
  const { DatabaseSync } = await import("node:sqlite");
  const database = new DatabaseSync(path, { readOnly: true, timeout: 1_000 });
  try {
    const rows = database.prepare(`
      SELECT json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS id,
        min(t.archived_at IS NOT NULL OR t.deleted_at IS NOT NULL
          OR coalesce(json_extract(t.payload_json, '$.settledOverride') = 'settled', 0)) AS finished
      FROM orchestration_v2_projection_provider_threads p
      JOIN orchestration_v2_projection_threads t ON t.thread_id = json_extract(p.payload_json, '$.appThreadId')
      WHERE id IS NOT NULL GROUP BY id`).all();
    return new Map(rows.map((row) => [String(row.id), row.finished === 1]));
  } finally {
    database.close();
  }
}

/**
 * Keeps sessions that a batch can process. A T3 Code thread must be settled, archived, or deleted.
 * Other sessions, and all sessions when the database is unreadable, must be idle for 24 hours.
 * @param {string} [t3Database]
 */
export async function finishedSessions(sessions, t3Database, now = Date.now()) {
  let threads = new Map();
  let warning;
  if (t3Database) {
    try {
      threads = await t3Threads(t3Database);
    } catch (error) {
      warning = `Cannot read T3 Code threads from ${t3Database}: ${error.message}. Sessions must be idle for 24 hours instead.`;
    }
  }
  const finished = [];
  let open = 0;
  let recent = 0;
  for (const session of sessions) {
    const settled = threads.get(session.id);
    if (settled ?? now - session.modified.getTime() >= IDLE_MS) finished.push(session);
    else if (settled === false) open += 1;
    else recent += 1;
  }
  const waiting = [...(open ? [`${open} with an unsettled T3 Code thread`] : []),
    ...(recent ? [`${recent} changed in the last 24 hours`] : [])];
  return { finished, notices: [...(waiting.length ? [`Sessions not ready yet: ${waiting.join(", ")}.`] : []), ...(warning ? [warning] : [])] };
}

// Harness text inside user messages is not evidence of what the user said.
function userText(text) {
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
}

// T3 Code sends its own instructions and runtime details around the request of a Mistral Vibe user.
function vibeUserText(text) {
  return userText(text.startsWith("<t3_code_instructions>")
    ? text.match(/<\/t3_code_instructions>\s*<user_request>\n?([\s\S]*)<\/user_request>/)?.[1] ?? text : text);
}

// Mistral Vibe adds the text of a SessionStart hook to the first user message.
const isHookText = (text) => text.startsWith("# Dream memory\n");

function resultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content === undefined || content === null ? "" : JSON.stringify(content);
  return content.map((part) => typeof part?.text === "string" ? part.text : `[${part?.type ?? "content"}]`).join("\n");
}

const entry = (id, timestamp, message) => ({ type: "message", id, timestamp, message });

function claudeEntries(rows) {
  const tools = new Map();
  const seen = new Set();
  return rows.flatMap((row) => {
    if (!["user", "assistant"].includes(row.type) || row.isMeta || row.isSidechain || row.isCompactSummary ||
        row.isApiErrorMessage || typeof row.uuid !== "string" || seen.has(row.uuid)) return [];
    seen.add(row.uuid);
    const parts = typeof row.message?.content === "string"
      ? [{ type: "text", text: row.message.content }] : row.message?.content ?? [];
    if (row.type === "assistant") {
      const content = parts.flatMap((part) => {
        if (part.type === "text") return [{ type: "text", text: part.text }];
        if (part.type !== "tool_use") return [];
        tools.set(part.id, part.name);
        return [{ type: "toolCall", id: part.id, name: part.name, arguments: part.input }];
      });
      return content.length ? [entry(row.uuid, row.timestamp, { role: "assistant", content })] : [];
    }
    const text = userText(parts.filter((part) => part.type === "text").map((part) => part.text).join("\n"));
    const results = parts.filter((part) => part.type === "tool_result").map((part, index) =>
      entry(index ? `${row.uuid}.${index}` : row.uuid, row.timestamp, {
        role: "toolResult", content: resultText(part.content),
        ...(tools.has(part.tool_use_id) ? { toolName: tools.get(part.tool_use_id) } : {}),
        ...(part.is_error === true ? { isError: true } : {}),
      }));
    return [...results, ...(text ? [entry(results.length ? `${row.uuid}.user` : row.uuid, row.timestamp, { role: "user", content: text })] : [])];
  });
}

// Codex sends instruction files and environment details with the user role.
function isCodexInjection(payload, text) {
  const kinds = payload.internal_chat_message_metadata_passthrough?.content_item_kinds;
  if (Array.isArray(kinds) && kinds.length) return !kinds.some((kind) => String(kind).startsWith("user."));
  return /^\s*(# AGENTS\.md instructions|<(environment_context|user_instructions|INSTRUCTIONS|turn_aborted|subagent_notification)\b)/.test(text);
}

function codexArguments(payload) {
  const value = payload.arguments ?? payload.input ?? payload.action ?? {};
  return typeof value === "string" ? parse(value) ?? { input: value } : value;
}

function codexEntries(rows) {
  const tools = new Map();
  const seen = new Set();
  return rows.flatMap((row, index) => {
    const payload = row.type === "response_item" ? row.payload : undefined;
    if (!payload) return [];
    const id = typeof payload.id === "string" && !/[\s|]/.test(payload.id) ? payload.id : `item-${index}`;
    if (seen.has(id)) return [];
    seen.add(id);
    if (payload.type === "message" && ["user", "assistant"].includes(payload.role)) {
      const raw = (payload.content ?? []).map((part) => part.text).filter((text) => typeof text === "string").join("\n");
      if (payload.role === "user" && isCodexInjection(payload, raw)) return [];
      const text = payload.role === "user" ? userText(raw) : raw;
      return text ? [entry(id, row.timestamp, { role: payload.role, content: [{ type: "text", text }] })] : [];
    }
    if (["function_call", "custom_tool_call", "local_shell_call"].includes(payload.type)) {
      const name = payload.name ?? "shell";
      tools.set(payload.call_id, name);
      return [entry(id, row.timestamp, { role: "assistant", content: [{ type: "toolCall", id: payload.call_id, name, arguments: codexArguments(payload) }] })];
    }
    if (["function_call_output", "custom_tool_call_output"].includes(payload.type)) {
      return [entry(id, row.timestamp, { role: "toolResult", content: resultText(payload.output),
        ...(tools.has(payload.call_id) ? { toolName: tools.get(payload.call_id) } : {}) })];
    }
    return [];
  });
}

function vibeRows(current) {
  const session = dirname(current);
  const { projection_state: state } = readJson(join(session, "generations", readJson(current).generation, "manifest.json"));
  return state.chunks.flatMap((hash) => readJson(join(session, "chunks", `${hash}.json`)));
}

function vibeEntries(rows) {
  return rows.flatMap((row) => {
    const timestamp = new Date(row.createdAt).toISOString();
    if (row.type === "message" && ["user", "assistant"].includes(row.role)) {
      const raw = (row.content ?? []).map((part) => part.text).filter((text) => typeof text === "string" && !isHookText(text)).join("\n");
      const text = row.role === "user" ? vibeUserText(raw) : raw;
      return text ? [entry(row.id, timestamp, { role: row.role, content: [{ type: "text", text }] })] : [];
    }
    // An effect holds a tool call together with its result.
    if (row.type !== "effect" || row.detail?.kind !== "tool") return [];
    const { toolName: name, input } = row.detail;
    const value = row.state?.output?.structured_content;
    const output = typeof value?.stdout === "string" ? [value.stdout, value.stderr].filter(Boolean).join("\n")
      : resultText(value ?? row.state?.output?.content ?? row.state);
    return [
      entry(row.id, timestamp, { role: "assistant", content: [{ type: "toolCall", id: row.toolCallId, name, arguments: input }] }),
      entry(`${row.id}.result`, timestamp, { role: "toolResult", toolName: name, content: output,
        ...(row.state?.type !== "success" || value?.returncode ? { isError: true } : {}) }),
    ];
  });
}

/** Returns entries in the shape of a Pi session branch. */
export function readHarnessEntries(session) {
  if (session.harness === "vibe") return vibeEntries(vibeRows(session.path));
  const rows = readFileSync(session.path, "utf8").split("\n").filter(Boolean).map(parse).filter(Boolean);
  return session.harness === "claude" ? claudeEntries(rows) : codexEntries(rows);
}
