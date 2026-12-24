#!/usr/bin/env -S -u LD_LIBRARY_PATH node
// T3 Code's Mistral Vibe sets LD_LIBRARY_PATH to its own old libraries. Node cannot start with them.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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

Every command needs --config. The file sets dataDir, memory, and the worker models.
Without --yes, a command that needs confirmation prints what it would do and stops.
Note kinds: ${NOTE_KINDS.join(", ")}.
`;

const COMMANDS = { start: "dream", check: "dream-check", status: "dream-status", review: "dream-review",
  apply: "dream-apply", discard: "dream-discard", resume: "dream-resume" };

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

function piPackage() {
  const path = (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir, "pi")).find((file) => existsSync(file));
  if (!path) throw new Error("Pi is not on PATH. Dream batches use Pi as the background worker.");
  let dir = dirname(realpathSync(path));
  while (dir !== dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).name === "@earendil-works/pi-coding-agent") return dir;
    dir = dirname(dir);
  }
  throw new Error(`Cannot find the Pi package for ${path}.`);
}

// Runs the extension's own command handlers, so Pi and this command share one implementation.
async function loadCommands() {
  const host = piPackage();
  const { createJiti } = await import(pathToFileURL(join(host, "node_modules", "jiti", "lib", "jiti.mjs")).href);
  const jiti = createJiti(import.meta.url, { alias: {
    "@earendil-works/pi-coding-agent": join(host, "dist", "index.js"),
    typebox: createRequire(join(host, "package.json")).resolve("typebox"),
  } });
  const { registerDream } = await jiti.import(join(dirname(fileURLToPath(import.meta.url)), "index.ts"));
  const commands = new Map();
  registerDream({ on() {}, registerTool() {},
    registerCommand: (name, command) => commands.set(name, command.handler) }, readConfig);
  return commands;
}

async function run(name, args) {
  const { dataDir } = readConfig();
  const yes = args.includes("--yes");
  // Handlers name Pi slash commands in their messages.
  const say = (text) => text.replace(/\/dream-([a-z]+)/g, "dream $1").replace(/\/dream\b/g, "dream start");
  const handler = (await loadCommands()).get(COMMANDS[name]);
  await handler(args.filter((arg) => arg !== "--yes").join(" "), {
    cwd: projectFolder(process.cwd(), dataDir), hasUI: true, modelRegistry: { find: () => undefined },
    ui: {
      confirm: async (title, body) => {
        console.log(`${title}\n${say(body)}`);
        if (!yes) console.log("\nNothing changed. Run the same command with --yes after the user agrees.");
        return yes;
      },
      notify: (text, level) => {
        if (level === "error") process.exitCode = 1;
        (level === "error" ? console.error : console.log)(say(text));
      },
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
