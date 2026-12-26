---
name: dream
description: Consolidate past sessions and pending notes into shared Dream memory, or review, apply, check, and discard memory batches. Use when the user asks to dream, consolidate memory, review or apply a dream batch, or see dream status. Do not use it to record a single note.
---

# Dream

Use the standalone `dream` command from `clis/dream`. It shares one inbox and memory store between Pi, Claude Code, Codex, and Mistral Vibe. Reading memory and recording notes do not need Pi. Consolidation starts Pi workers in the background, so Pi must be installed and authenticated.

Add `--config <file.json>` to every command below. Use the path from the `dream note` command in your session-start "Dream memory" text. If that text is missing, use `~/.claude/dream.json` in Claude Code, `~/.codex/dream.json` in Codex, or `~/.vibe/dream.json` in Mistral Vibe. In Pi, use `~/.pi/agent/dream.json`. The file sets the memory folders, the data folder, and the worker models. All harnesses must use the same `dataDir` to share notes and jobs. The recommended data folder is `~/.local/share/dream`; its `inbox/` holds pending notes and its `jobs/` holds batches and retained evidence. Existing installations can keep their configured folders. Do not move or delete them during a batch.

Run each command from the project folder. Batches cover that project. Add `--all` to include its sub-folders.

## Rules

- `start`, `check`, `apply`, `discard`, and `resume` need confirmation. Without `--yes` they only print what they would do.
- Show the user that summary, including the models and session count. Add `--yes` only after the user agrees to that action. A request to start a batch does not authorize `apply`.
- Never edit accepted memory files or merge a `dream/` branch yourself.
- If a command reports an error, show it. Do not remove locks or job files.

## Run a batch

1. Run `dream status` to see available sessions, pending notes, and earlier jobs. If a job is `ready`, offer to review it first.
2. Run `dream start [--all] [count]`. The default count is 10 sessions. Show the summary and ask the user.
3. After approval, run the same command with `--yes`. Report the job ID and stop. A batch can take from minutes to more than an hour. Do not poll it.

Only finished sessions are included. A T3 Code thread is finished when it is settled, archived, or deleted. Other sessions are finished after 24 hours without a change. Notes from unfinished sessions are included. Show the user any line about sessions that are not ready.

## Review and apply

1. Run `dream review [job-id]`. Read the review file that it names.
2. Tell the user what changes in each memory file and which evidence supports it. Point out weak evidence, lost content, and wrong scopes.
3. Run `dream apply [job-id]` only after the user approves. Then run it again with `--yes`.
4. If the command says that a worker resolves a merge, review the job again when it is ready.

Use `dream discard [job-id]` to reject a batch. Its notes stay in the inbox.

## Other commands

- `dream check <file.md>` or `dream check --all`: check accepted memory against retained evidence.
- `dream resume [job-id]`: continue a failed job.
