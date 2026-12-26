#!/usr/bin/env -S -u LD_LIBRARY_PATH node
// T3 Code's Mistral Vibe sets LD_LIBRARY_PATH to its own old libraries. Node cannot start with them.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { hookContext, loadConfig, projectFolder, recordWorktree } from "./context.mjs";
import { NOTE_KINDS, STATEMENT_LIMIT, SUBJECT_LIMIT, writeNote } from "./store.mjs";

const USAGE = `Usage: dream <command> --config <file.json>

  context                       Serve a SessionStart hook. Reads the hook JSON from standard input.
  note --session <id> --kind <kind> --subject <text> [--project <folder>] [--memory-path <file.md>]
                                Record a note. Reads the statement from standard input.
  start [--all] [count] [--yes] Start a background batch for this project.
  check --all|<file.md>... [--yes]
                                Check accepted memory against retained evidence.
  status [job-id]               Show session coverage, pending notes, and jobs.
  review [job-id]               Publish the review branch and write the review file.
  apply [job-id] [--yes]        Merge a reviewed job into accepted memory.
  discard [job-id] [--yes]      Delete a job's branch and candidate files.
  resume [job-id] [--yes]       Resume a failed job.

Every command except help needs --config. The file sets dataDir, memory, and the worker models.
Without --yes, a command that needs confirmation prints what it would do and stops.
Recommended dataDir for new setups: ~/.local/share/dream (set it explicitly).
Pi is required for background workers and session coverage, not context, note, or help.
Note kinds: ${NOTE_KINDS.join(", ")}.
`;

const COMMANDS = { start: "startDream", check: "startCheck", status: "statusDream", review: "reviewDream",
  apply: "applyDream", discard: "discardDream", resume: "resumeDream" };

const args = process.argv.slice(2);

function takeConfigPath() {
  const index = args.findIndex((arg) => arg === "--config" || arg.startsWith("--config="));
  if (index < 0) return undefined;
  const [option, value] = args.splice(index, args[index] === "--config" ? 2 : 1);
  const path = option === "--config" ? value : option.slice("--config=".length);
  return path ? resolve(path) : undefined;
}
const configPath = takeConfigPath();

function readConfig() {
  if (!configPath) throw new Error("Supply --config <file.json>.");
  return loadConfig(configPath);
}

const readInput = () => readFileSync(0, "utf8");

// A hook failure must not block a session, so this reports the problem as context and succeeds.
async function context() {
  let additionalContext;
  let input = {};
  try {
    input = JSON.parse(readInput());
    const cwd = input.cwd ?? process.cwd();
    const config = readConfig();
    await recordWorktree(cwd, config.dataDir).catch(() => {});
    additionalContext = hookContext({ cwd, sessionId: input.session_id, config, configPath });
  } catch (error) {
    additionalContext = `Dream memory is unavailable: ${error.message}`;
  }
  // Mistral Vibe uses snake case for its event names and for the reply.
  const reply = input?.hook_event_name === "session_start"
    ? { hook_specific_output: { additional_context: additionalContext } }
    : { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } };
  process.stdout.write(`${JSON.stringify(reply)}\n`);
}

function note(args) {
  const { values } = parseArgs({ args, options: {
    session: { type: "string" }, kind: { type: "string" }, subject: { type: "string" },
    project: { type: "string" }, "memory-path": { type: "string" },
  } });
  if (!values.session || !values.subject) throw new Error("Supply --session, --kind, and --subject.");
  if (!NOTE_KINDS.includes(values.kind)) throw new Error(`Set --kind to one of: ${NOTE_KINDS.join(", ")}.`);
  if (values.subject.length > SUBJECT_LIMIT) throw new Error(`The subject has more than ${SUBJECT_LIMIT} characters.`);
  const statement = readInput().trim();
  if (!statement || statement.length > STATEMENT_LIMIT) {
    throw new Error(`Supply a statement of 1 to ${STATEMENT_LIMIT} characters on standard input.`);
  }
  const { dataDir } = readConfig();
  const saved = writeNote(dataDir, { kind: values.kind, subject: values.subject, statement,
    memoryPath: values["memory-path"], sessionId: values.session, cwd: projectFolder(values.project ?? process.cwd(), dataDir) });
  console.log(`Note ${saved.id} recorded for the next dream batch.`);
}

async function run(name, args) {
  const config = readConfig();
  const yes = args.includes("--yes");
  // Handlers name Pi slash commands in their messages.
  const say = (text) => text.replace(/\/dream-([a-z]+)/g, "dream $1").replace(/\/dream\b/g, "dream start");
  const { [COMMANDS[name]]: operation } = await import("./service.mjs");
  await operation(config, args.filter((arg) => arg !== "--yes").join(" "), {
    cwd: projectFolder(process.cwd(), config.dataDir),
    confirm: async (title, body) => {
      console.log(`${title}\n${say(body)}`);
      if (!yes) console.log("\nNothing changed. Run the same command with --yes after the user agrees.");
      return yes;
    },
    notify: (text, level) => {
      if (level === "error") process.exitCode = 1;
      (level === "error" ? console.error : console.log)(say(text));
    },
  });
}

const command = args.shift();
try {
  if (command === "context") await context();
  else if (command === "note") note(args);
  else if (Object.hasOwn(COMMANDS, command ?? "")) await run(command, args);
  else {
    (command === undefined || ["help", "--help", "-h"].includes(command) ? process.stdout : process.stderr).write(USAGE);
    if (command !== undefined && !["help", "--help", "-h"].includes(command)) process.exitCode = 2;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
