# Freehand-style context editing plan

Status: Completed — 2026-12-08

## 1. Brief

Port Freehand's context management to Pi as one extension. The model edits a JSON file that mirrors its context. Pi applies the edits as `context_edit` entries. A meter line after each turn shows context size and cost.

## 2. Current state / relevant context

Freehand (microsoft/FreeHand) writes `transcript.json` after every turn and sends the model's edited version next. Pi has append-only `context_edit` entries that omit or replace one message in model context. `turn_end` handlers can return them as drafts. Each handler's returned entries replace the running list, so a handler must keep `event.entries`. pi-ai adds `No result provided` for a tool call without a result. It does not repair a tool result without its call.

## 3. Proposed implementation

- `context` hook: write the context file from `buildSessionProjection()`, unless the file has unapplied edits.
- `turn_end` hook: if the file changed, diff it against the last written items and return one `context_edit` per changed item. Then add a hidden meter `custom_message`. A stored meter keeps a stable prefix for the prompt cache.
- `before_agent_start`: add an `editable-context` prompt section with the file path and the session file path.
- Deleting an assistant item also omits its tool results. Deleting a tool result alone replaces it with `[removed]`. Empty text means removal.
- Assistant edits keep thinking and tool call blocks. Only text and tool call arguments change.
- Invalid JSON, unknown ids, and added items change nothing. The next meter line reports them.

## 4. File-by-file impact

- `extensions/pi-freehand-context/pi-freehand-context.ts`: extension.
- `extensions/pi-freehand-context/pi-freehand-context.test.ts`: Node assert check.
- `extensions/pi-freehand-context/SYSTEM.example.md`: short replacement system prompt for trials.
- `extensions/pi-freehand-context/package.json`: package manifest.
- `extensions/pi-freehand-context/pi-freehand` and `config.example.sh`: trial launcher and its example configuration. Personal settings stay in `~/.config/pi-freehand/config.sh`.
- `docs/pi-freehand-context.md` and `docs/README.md`: behavior, trial command, limits.

## 5. Risks and edge cases

- `context_edit` cannot reorder or insert messages.
- Each edit of an old message invalidates the prompt cache from that message onward.
- Pi threshold compaction stays on as a safety net. Compacted items leave the file.
- Removing a user message can put two assistant messages next to each other. Provider behavior is untested.
- The in-memory snapshot is lost on reload. The file is then rewritten without a diff.

## 6. Validation / testing

Adjacent test for item building, diff rules, assistant content, meter, and hook flow. TypeScript strict check. A real `pi -p` run that edits the file and shows the edit applied in the session.

## 7. Step-by-step execution checklist

- [x] Verify `context_edit`, `turn_end`, and orphan tool handling in Pi source.
- [x] Add extension, example prompt, and adjacent test.
- [x] Run test and type check.
- [x] Run a real Pi session and inspect the session file.
- [x] Document behavior and run hygiene checks.

Validation: The adjacent test passed with Pi's installed jiti. TypeScript strict checking passed for both files. A real `pi -p` run with Claude Haiku 5.5 ran `cat` on a 3,000-line file, then edited the context file with Python. The session file showed one `context_edit` entry for that tool result. The meter context size fell from 23,180 to 10,692 tokens. The provider accepted the edited context. `git diff --check` passed. `pre-commit run --all-files` could not install gitleaks behind the proxy. The run with `SKIP=gitleaks` had no other hooks. The interactive TUI was not tested. The launcher ran with the personal configuration (8 tools) and with a small configuration file. The small run skipped a missing local path with a warning and downloaded an `npm:` source.

## 8. Open questions / assumptions

The user approved a separate trial mode first. The extension is not installed into `~/.pi`. The trial launches it with `-e`.
