---
name: dream
description: Consolidate past sessions and pending notes into shared Dream memory with automatic acceptance, or audit, check, resume, and discard memory batches. Use when the user asks to dream, consolidate memory, review or accept a dream batch, or see dream status. Do not use it to record a single note.
---

# Dream

Use the standalone `dream` command from `clis/dream`. It shares one inbox and memory store between Pi, Claude Code, Codex, and Mistral Vibe. Reading memory and recording notes do not need Pi. Consolidation starts Pi workers in the background, so Pi must be installed and authenticated.

Add `--config <file.json>` to every command below. Use the path from the `dream note` command in your session-start "Dream memory" text. If that text is missing, use `~/.claude/dream.json` in Claude Code, `~/.codex/dream.json` in Codex, or `~/.vibe/dream.json` in Mistral Vibe. In Pi, use `~/.pi/agent/dream.json`. The file sets the memory folders, the data folder, and the worker models. All harnesses must use the same `dataDir` to share notes and jobs. The recommended data folder is `~/.local/share/dream`; its `inbox/` holds pending notes and its `jobs/` holds batches and retained evidence. Existing installations can keep their configured folders. Do not move or delete them during a batch.

Run each command from the project folder. Batches cover that project. Add `--all` to include its sub-folders.

## Rules

- `start`, `check`, `discard`, and `resume` need confirmation. Without `--yes` they only print what they would do.
- Show the user that summary, including the models and session count. For `start`, `check`, and `resume`, explain that approval authorizes paid model work, automatic changes to accepted memory, marking the batch's sessions processed, and consuming its batch notes. Checks do not take new sessions or pending notes. Add `--yes` only after the user agrees to that action. No separate apply approval follows.
- Never edit accepted memory files or merge a `dream/` branch yourself. There is no public apply command.
- Do not schedule automatic batches. Loading context, checking status, or reviewing a job does not authorize acceptance of old ready jobs.
- If a command reports an error, show it. Do not remove locks or job files. Acceptance refuses dirty memory or a repository not checked out on `master`; do not bypass these checks.

## Run a batch

1. Run `dream status` to see available sessions, pending notes, and earlier jobs. If a job is `ready`, explain that accepting it requires a confirmed `dream resume [job-id]`; review is optional.
2. Run `dream start [--all] [count]`. The default count is 10 sessions. Show the summary and ask the user to approve paid work and automatic acceptance.
3. After approval, run the same command with `--yes`. Report the job ID and stop. A batch can take from minutes to more than an hour. Do not poll it.

Only finished sessions are included. A T3 Code thread is finished when it is settled, archived, or deleted. Other sessions are finished after 24 hours without a change. Notes from unfinished sessions are included. Show the user any line about sessions that are not ready.

Successful jobs finish as `applied` after validation. If newer accepted memory conflicts, a conflict worker resolves it and immediately applies the validated result. It allows up to three attempts if `master` keeps moving. Acceptance runs under the shared state lock; model work runs outside it. The temporary branch is deleted after acceptance, but candidates, logs, findings, and evidence remain available.

## Optional audit

1. Run `dream review [job-id]`. Read the review file that it names. It works for applied jobs using the recorded commit, even after branch deletion.
2. Tell the user what changed in each memory file and which evidence supports it. Point out weak evidence, lost content, and wrong scopes. Semantic checks are not perfect, so an optional human audit is recommended.

Review is an after-the-fact audit, not an acceptance gate. Use `dream discard [job-id]` to reject an unaccepted batch; its notes stay in the inbox. Discard refuses queued, running, and applied jobs and cannot undo acceptance.

## Other commands

- `dream check <file.md>` or `dream check --all`: check accepted memory against retained evidence, then automatically accept validated corrections after confirmation.
- `dream resume [job-id]`: continue a failed job or accept an old ready job after confirmation. A failed apply retries acceptance without rerunning valid completed extraction or consolidation. Fix the reported safety issue before retrying; do not remove recovery artifacts.
