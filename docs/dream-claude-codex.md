# Dream memory in Claude Code, Codex, and Mistral Vibe

The `dream` command gives Claude Code, Codex, and Mistral Vibe the features of [Pi Dream](pi-dream.md). All harnesses share the same notes, jobs, and accepted memory. The command works in the terminal and in T3 Code threads.

Pi must stay installed and signed in. It runs the background workers. You do not need to open it.

## What each part does

| Feature | How it works |
| --- | --- |
| Read memory | A `SessionStart` hook runs `dream context`. The agent gets the memory index and pending notes for the project. |
| Record notes | The hook text tells the agent when and how to run `dream note`. |
| Consolidate | `dream start` creates a background batch. The `dream` skill guides the agent. |
| Accept changes | `dream review` writes the review file. `dream apply` merges the job after you approve it. |

Run `dream --help` to see all commands. Add `--config` to each one, as described below. `start`, `check`, `apply`, `discard`, and `resume` need `--yes`. Without it, they print a summary and change nothing.

## Configuration

The `dream` command does not read the settings of any harness. Each command needs `--config <file.json>`. Without it, the command stops with an error. Each harness has its own file, so each can have different values:

| Harness | File | Who passes it |
| --- | --- | --- |
| Claude Code | `~/.claude/dream.json` | The `SessionStart` hook |
| Codex | `~/.codex/dream.json` | The `SessionStart` hook |
| Mistral Vibe | `~/.vibe/dream.json` | The `session_start` hook |
| Pi | `~/.pi/agent/dream.json` | The Pi Dream extension reads it |

The hook text repeats the path, so the agent uses the same file for notes and batches.

```json
{
  "dataDir": "~/.pi/agent/dreams",
  "memory": {
    "writeDir": "~/notes/memory_desktop",
    "readDirs": ["~/notes/memory_desktop", "~/notes/memory_laptop"]
  },
  "t3Database": "~/.t3/userdata/statev2.sqlite",
  "workerModel": "openai-codex/gpt-6.1-terra",
  "orchestratorModel": "openai-codex/gpt-6.3-astra",
  "orchestratorThinking": "medium"
}
```

- `dataDir` holds notes, jobs, and the list of processed sessions. It is required here. Harnesses with the same `dataDir` share notes and jobs.
- `memory.writeDir` is the only folder that a batch changes. It is required here.
- `memory.readDirs` lists the folders to show in new sessions. The default is `writeDir`.
- `t3Database` is optional. It lets a batch see which T3 Code threads are settled. See [Sessions](#sessions).
- `workerModel` and `orchestratorModel` are Pi model names, because Pi runs the workers. `model` sets both. `orchestratorThinking` and `extensions` work as in [Pi Dream](pi-dream.md#model-and-privacy).

Paths can be absolute, start with `~/`, or be relative to the folder of the file. If two harnesses use different `writeDir` folders, give them different `dataDir` folders too. Otherwise, a session that one harness processed is not available to the other. `PI_DREAM_HOME` and `PI_DREAM_MEMORY_ROOT` still override `dataDir` and `memory`.

## Sessions

A batch reads these files, in addition to Pi sessions:

- Claude Code: `~/.claude/projects/*/<session-id>.jsonl`, or the same path below `CLAUDE_CONFIG_DIR`.
- Codex: `rollout-*.jsonl` below `~/.codex/sessions/` and `~/.codex/archived_sessions/`, or below `CODEX_HOME`.
- Mistral Vibe: the folders below `~/.vibe/logs/session/unified/`, or below `VIBE_HOME`.

The readers keep user text, assistant text, tool calls, and tool results. They exclude hook output, instruction files, system reminders, thinking, compaction summaries, and subagent sessions. The redaction rules of Pi Dream apply.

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
npm ci --prefix extensions/pi-dream
ln -s "$PWD/extensions/pi-dream/cli.mjs" ~/.local/bin/dream
ln -s "$PWD/skills/dream" ~/.claude/skills/dream
```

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
node --test extensions/pi-dream/harness.test.mjs
```

The tests use temporary folders and no model. They cover both session formats, excluded text, worktree mapping, hook limits, the printed note command, and the confirmation gate. One test runs a batch through start, review, and apply with a stand-in worker. It is skipped when `pi` is not on `PATH`.
