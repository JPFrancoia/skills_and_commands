# Dream memory for Claude Code and Codex

## 1. Brief

Give Claude Code and Codex the features of Pi Dream: read memory, record notes, and consolidate sessions into memory. The user now runs both harnesses through T3 Code. One shared store must serve Pi, Claude Code, and Codex.

## 2. Current state / relevant context

- `extensions/pi-dream/index.ts` adds memory to Pi's system prompt, registers `dream_note`, and registers the `/dream*` commands.
- `store.mjs`, `sources.mjs`, `review.mjs`, and `runner.mjs` do not use the Pi API. The runner starts `pi` as a worker process.
- `index.ts` gets sessions only from Pi's `SessionManager`.
- Claude Code stores sessions in `~/.claude/projects/*/<id>.jsonl`. Codex stores them in `~/.codex/sessions/**/rollout-*.jsonl`.
- Both harnesses support a `SessionStart` hook that returns `additionalContext`. Claude Code limits it to 10,000 characters. Codex skips a hook until the user trusts it.
- T3 Code runs threads in Git worktrees below `~/.t3/worktrees`. Memory scopes name the main checkout.

## 3. Proposed implementation

Add a `dream` command to the existing package. Keep Pi as the background worker, as the user decided.

- `dream context` serves the hook. `dream note` records a note. Neither loads Pi, so both are fast.
- The other subcommands load `index.ts` with Pi's own loader and call its command handlers. This keeps one implementation of batch, review, and apply.
- Session readers convert Claude Code and Codex files to the entry shape that `index.ts` already uses.
- The hook gives the agent an exact `dream note --session <id>` command. This is more reliable than environment variables, which nested harnesses inherit.

Each harness has its own `dream.json`, and `dream` takes its path with `--config`. The first version read Pi's `settings.json`. The user rejected that, because it tied two harnesses to a third one.

Rejected: native harness memories, because each harness has its own store and no review. Rejected: an MCP server for notes, because it does not know the session. Rejected: a rewrite of the runner for `codex exec` or `claude -p`, because it replaces tested code for no present benefit.

## 4. File-by-file impact

- `extensions/pi-dream/context.mjs` (new): settings, memory index, note index, worktree mapping, and context text. Shared with `index.ts` and `worker-extension.ts`.
- `extensions/pi-dream/harness-sessions.mjs` (new): list and read Claude Code and Codex sessions.
- `extensions/pi-dream/cli.mjs` (new): the `dream` command.
- `extensions/pi-dream/index.ts`, `worker-extension.ts`: use the shared functions and include harness sessions.
- `skills/dream/SKILL.md` (new): tells an agent how to run a batch, review it, and apply it.
- `docs/dream-claude-codex.md` (new), `docs/pi-dream.md`, `docs/README.md`.
- Live setup: `~/.local/bin/dream`, a hook in each harness configuration, one skill link.

## 5. Risks and edge cases

- A session is processed once. An open T3 thread can continue later. Batches therefore wait until the thread is settled, archived, or deleted in T3 Code. Sessions without a T3 thread, or without a readable T3 database, wait for 24 hours without a change.
- T3 Code can delete a worktree. The hook records the worktree and its main checkout, so old sessions keep their project.
- Injected instructions and memory must not become evidence. The readers exclude hook output, instruction files, reminders, subagents, and summaries.
- Session file formats are not stable interfaces. A file that cannot be read is skipped.
- Agents run commands without an interactive prompt. Commands that need confirmation print the summary and stop unless `--yes` is present.
- A hook failure must not block a session. `dream context` always exits with status 0.

## 6. Validation / testing

- Unit tests for readers, worktree mapping, context limits, notes, and the confirmation gate. They use temporary folders and no model.
- Existing Pi Dream suites still pass.
- A live Claude Code T3 thread receives memory and records a note. The same check for Codex follows after the user trusts the hook.

## 7. Step-by-step execution checklist

- [x] Move shared functions to `context.mjs`. Existing suites pass.
- [x] Add the readers and include them in batches, status, and note sources. New tests pass.
- [x] Add the command, the skill, and the documentation.
- [x] Install the command, hooks, and skill link. Direct hook calls return valid output.
- [x] Verify a live Claude Code T3 thread.
- [x] Give each harness its own `dream.json`. The command takes `--config` and reads no harness settings. All suites pass.
- [x] Use the T3 settled state to select sessions. New tests pass.
- [x] Verify a live Codex T3 thread after the user trusts the hook.
- [x] Add Mistral Vibe: configuration, hook, session reader, and a live T3 thread. New tests pass.
- [ ] Run and review a first batch with real models.

## 8. Open questions / assumptions

- The user chose the T3 settled state over a 24-hour limit for T3 threads. The T3 database is private, so the limit stays as a fallback. Notes from open threads remain available at once.
- Assumption: rewound messages in a Claude Code file can appear as evidence. The reader does not rebuild branches.
- Scheduling is out of scope until the user trusts manual batches.
