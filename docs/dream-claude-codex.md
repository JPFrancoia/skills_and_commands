# Dream memory in Claude Code, Codex, and Mistral Vibe

Dream is a standalone memory tool. Its `dream` command works in Claude Code, Codex, Mistral Vibe, terminal sessions, and T3 Code threads. Harnesses can share notes, jobs, evidence, state, and accepted memory through explicit configuration. [Pi Dream](pi-dream.md) is its thin Pi adapter.

The core package in `clis/dream` owns the CLI, services, storage, session readers, runner, worker integration, formatter, and Node tests. `extensions/pi-dream` owns Pi's tools, UI, context injection, slash commands, and adapter tests. The CLI calls core services directly, without fake-registering Pi UI through `jiti`.

`dream context`, `dream note`, and `dream --help` work without Pi. Consolidation still uses Pi workers: keep Pi installed and authenticated for model work. You do not need to open a Pi session.

## What each part does

| Feature | How it works |
| --- | --- |
| Read memory | A `SessionStart` hook runs `dream context`. The agent gets the memory index and pending notes for the project. |
| Record notes | The hook text tells the agent when and how to run `dream note`. |
| Consolidate | `dream start` creates a background batch that applies automatically after validation. The `dream` skill guides the agent. |
| Check memory | `dream check` checks accepted files against retained evidence and applies validated corrections automatically. |
| Audit changes | `dream review` writes an optional after-the-fact audit, including for applied jobs whose temporary branch was deleted. |

Run `dream --help` to see all commands. Add `--config` to commands that use configuration, as described below. `start`, `check`, `discard`, and `resume` need `--yes`. Without it, they print a summary and change nothing. Approval for `start`, `check`, or `resume` authorizes paid model work and automatic acceptance: accepted-memory changes, marking the batch's sessions processed, and consuming its batch notes. Checks do not take new sessions or pending notes. There is no separate public apply command and no scheduled automatic start.

Successful runners finish as `applied`. Acceptance refuses dirty memory or a repository not checked out on `master`. Concurrent changes are merged automatically; a conflict worker resolves conflicts and immediately applies the validated result, with up to three attempts if `master` keeps moving. Acceptance is serialized under the shared state lock; model work runs outside it. Candidate files, logs, and evidence remain available after acceptance, while the accepted temporary branch is deleted.

Use confirmed `dream resume [job-id]` to retry failed acceptance without rerunning valid completed workers, or to accept an old `ready` job. Loading context, checking status, and reviewing a job do not apply old ready jobs. `dream review` uses the recorded commit after acceptance, so it does not need the deleted branch. Semantic checks are not perfect; an optional human audit is recommended. See [Automatic acceptance and optional review](pi-dream.md#automatic-acceptance-and-optional-review) for safety and recovery details.

## Configuration

The `dream` command does not read the settings of any harness. Commands that use configuration need `--config <file.json>`; help does not. A missing configuration is reported as an error (or unavailable-memory context for a session hook). Each harness has its own file, so each can have different values:

| Harness | File | Who passes it |
| --- | --- | --- |
| Claude Code | `~/.claude/dream.json` | The `SessionStart` hook |
| Codex | `~/.codex/dream.json` | The `SessionStart` hook |
| Mistral Vibe | `~/.vibe/dream.json` | The `session_start` hook |
| Pi | `~/.pi/agent/dream.json` | The Pi Dream adapter reads it |

The hook text repeats the path, so the agent uses the same file for notes and batches.

```json
{
  "dataDir": "~/.local/share/dream",
  "memory": {
    "writeDir": "~/notes/dream/memory_desktop",
    "readDirs": ["~/notes/dream/memory_desktop", "~/notes/dream/memory_laptop"]
  },
  "t3Database": "~/.t3/userdata/statev2.sqlite",
  "workerModel": "openai-codex/gpt-6.1-terra",
  "orchestratorModel": "openai-codex/gpt-6.3-astra",
  "orchestratorThinking": "medium"
}
```

- `dataDir` holds the inbox, jobs, retained evidence, and processed-session state. It is required here. `~/.local/share/dream` is the recommended shared location, not a change to existing defaults. Harnesses with the same `dataDir` share notes and jobs.
- `memory.writeDir` is the only folder that a batch changes. It is required here. Keep accepted memory in a separate private Git store, such as `~/notes/dream/memory_desktop`, not inside `dataDir`.
- `memory.readDirs` lists the folders to show in new sessions. The default is `writeDir`.
- `t3Database` is optional. It lets a batch see which T3 Code threads are settled. See [Sessions](#sessions).
- `workerModel` and `orchestratorModel` are Pi model names, because Pi runs the workers. `model` sets both. `orchestratorThinking` and `extensions` work as in [Pi Dream](pi-dream.md#model-and-privacy).

Configuration paths can be absolute, start with `~/`, or be relative to the folder of the file. If two harnesses use different `writeDir` folders, give them different `dataDir` folders too. Otherwise, a session that one harness processed is not available to the other.

`DREAM_HOME` overrides `dataDir`. `DREAM_MEMORY_ROOT` overrides both `memory.writeDir` and `memory.readDirs` with one folder. If the corresponding new variable is unset, `PI_DREAM_HOME` or `PI_DREAM_MEMORY_ROOT` remains the fallback. The new names take precedence when both are set. Use absolute paths for environment overrides; these variables do not choose a configuration file.

### Existing installations

Source extraction does not migrate data or rewrite live configuration. The Pi adapter keeps its legacy defaults (`~/.pi/agent/dreams` and `~/.pi/agent/memory`), and existing explicit paths remain valid. Each harness still needs its own configuration file; there is no automatic shared-config discovery.

Relocate data only as a separate, safety-checked operation. Inspect active and reserved jobs, runners, locks, concurrent note writers, and the memory repository before changing paths. Preserve inbox contents, job/evidence records, processed-session state, and accepted Git history. Old manifests may still reference old absolute paths. Do not blindly move jobs or memory or rewrite manifests; verify retained evidence and all harness paths before retiring an old location. See [Existing data and relocation](pi-dream.md#existing-data-and-relocation).

## Sessions

A batch reads these files, in addition to Pi sessions:

- Claude Code: `~/.claude/projects/*/<session-id>.jsonl`, or the same path below `CLAUDE_CONFIG_DIR`.
- Codex: `rollout-*.jsonl` below `~/.codex/sessions/` and `~/.codex/archived_sessions/`, or below `CODEX_HOME`.
- Mistral Vibe: the folders below `~/.vibe/logs/session/unified/`, or below `VIBE_HOME`.

The readers keep user text, assistant text, tool calls, and tool results. They exclude hook output, instruction files, system reminders, thinking, compaction summaries, and subagent sessions. Dream's shared redaction rules apply.

A batch processes each session once, so it includes only finished Claude Code, Codex, and Mistral Vibe sessions:

- **T3 Code threads:** the thread must be settled, archived, or deleted. An open thread waits, whatever its age. By default, T3 Code settles a thread after 7 days without activity.
- **Other sessions:** the file must not have changed in the last 24 hours. The session files have no marker for a finished conversation.

`dream status` and `dream start` show how many sessions are not ready.

T3 Code does not document its database, so an update can change it. If `dream` cannot read it, or `t3Database` is not set, the 24-hour rule applies to all sessions. `dream` shows a warning when it cannot read the database. It opens the database in read-only mode.

If you continue a thread after a batch accepted it, later messages are not read again. Notes from open or continued threads still count.

If you rewind a Claude Code session, removed messages can stay in its file. The reader does not exclude them.

Claude Code deletes old session files. The `cleanupPeriodDays` setting controls the age limit. A deleted session cannot enter a batch.

## Worktrees

T3 Code can run a thread in a Git worktree. The command maps a worktree to its main checkout, so memory scopes and notes use the project folder. The hook records each mapping in `worktrees.json` in `dataDir`. This keeps the project of a session after T3 Code deletes the worktree.

## Installation

Run these commands from the repository root:

```bash
npm ci --prefix clis/dream
ln -s "$PWD/clis/dream/cli.mjs" ~/.local/bin/dream
ln -s "$PWD/skills/dream" ~/.claude/skills/dream
```

These links are for a new installation with `~/.local/bin` on `PATH` and no existing link at the destination. Inspect an existing `dream` command before replacing it; do not overwrite a live entry point blindly. Installing the standalone CLI does not install the Pi adapter or move data. The old `extensions/pi-dream/cli.mjs` entry point remains as a forwarder for existing links. For Pi integration, see [Installation](pi-dream.md#installation).

Codex finds the skill through its link to the `skills/` folder.

Create the configuration files. Then add the hook to `~/.claude/settings.json`:

```json
"hooks": {
  "SessionStart": [
    { "hooks": [{ "type": "command", "command": "\"$HOME/.local/bin/dream\" context --config \"$HOME/.claude/dream.json\"", "timeout": 15 }] }
  ]
}
```

Add the hook to `~/.codex/config.toml`:

```toml
[[hooks.SessionStart]]

[[hooks.SessionStart.hooks]]
type = "command"
command = '"$HOME/.local/bin/dream" context --config "$HOME/.codex/dream.json"'
timeout = 15
statusMessage = "Load Dream memory"
additionalContextLimit = 5000
```

Codex does not run a new or changed hook until you trust it. Start `codex` in a terminal, enter `/hooks`, open `SessionStart`, and trust `Load Dream memory`. Codex has no hook name field, so it shows the `statusMessage`. Changes to the `dream` code or to `dream.json` do not change the hook definition.

For Mistral Vibe, add the skills folder to `~/.vibe/config.toml`:

```toml
skill_paths = ["~/path/to/this/repository/skills"]
```

Add the hook to `~/.vibe/hooks.toml`. Vibe does not ask you to trust it:

```toml
[[hooks]]
name = "load-dream-memory"
type = "session_start"
command = '"$HOME/.local/bin/dream" context --config "$HOME/.vibe/dream.json"'
timeout = 15.0
description = "Load Dream memory"
```

In T3 Code, use an installed copy of Vibe instead of the copy that T3 Code downloads. The downloaded copy sets `LD_LIBRARY_PATH` to its own old libraries, so Node programs fail to start in the agent's shell. `dream` removes the variable for itself, but other Node programs still fail.

1. Run `uv tool install mistral-vibe`. To update it later, run `uv tool upgrade mistral-vibe`.
2. In `~/.t3/userdata/settings.json`, add `"source": "local"` and `"commandPath": "<home>/.local/bin/vibe-acp"` to the `config` of the Mistral Vibe provider. Use an absolute path.

Vibe reads a project's `AGENTS.md` only in a trusted folder, and T3 Code does not ask you to trust one. Run `vibe` in the folder in a terminal and accept the trust question, or use `/trusted-folders`.

A Codex thread with a workspace sandbox cannot write notes to the `dataDir` folder. Threads with full access can.

## Limits

Claude Code limits hook output to 10,000 characters. `dream context` stays below 9,500. If there are pending notes, the memory index leaves at least 3,000 characters for them. The text says how many files or notes are not listed.

If the hook cannot read memory, the session starts with a message that states the reason.

## Validation

```bash
node --test clis/dream/harness.test.mjs
```

The tests use temporary folders and no model. They cover the harness session formats, excluded text, worktree mapping, hook limits, the printed note command, explicit configuration, and the confirmation gate. One test runs a batch through start, automatic acceptance, and optional review with a stand-in worker. It is skipped when `pi` is not on `PATH`.

For all core Node suites, run `node --test clis/dream/*.test.mjs`. `cli.test.mjs` checks passive commands without Pi and environment aliases. The larger integration suite moved to `clis/dream/dream.test.ts`; Pi adapter suites remain in `extensions/pi-dream`. See [Validation](pi-dream.md#validation) for the TypeScript host-loader commands. These checks do not install packages, migrate live data, or make paid model calls.
