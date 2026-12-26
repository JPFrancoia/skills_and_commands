# Standalone Dream

## 1. Brief

Make Dream a standalone memory tool rather than a Pi extension with a command attached. Recording and reading memory must not require Pi. Consolidation keeps the existing Pi workers, with Pi also providing a thin interactive integration.

## 2. Current state / relevant context

- `extensions/pi-dream` owns the CLI, shared storage and evidence logic, worker runner, Pi tools and UI.
- The CLI loads Pi's TypeScript extension and simulates an extension/UI to run commands.
- Claude Code, Codex and Vibe readers already exist. Batches include their finished sessions, and can use open sessions as evidence for notes.
- Each harness explicitly chooses a configuration file. The shared `dataDir` contains inbox, jobs, retained sources and processed-session state.
- Accepted memory is a dedicated folder in a private containing Git repository. Jobs retain absolute paths and commit IDs. Moving only the Markdown files would break retained-evidence lookup.
- Unrelated sidebar/quota edits are present; preserve them.

## 3. Proposed implementation

Move the shared package to `clis/dream`, retaining the command name `dream`. Extract service operations with explicit confirmation, notification, model and session interfaces instead of pretending to be Pi. Keep `extensions/pi-dream` as the adapter for context injection, the note tool, slash commands and status. Isolate Pi's session APIs/worker execution; do not build other worker backends.

Use `~/.local/share/dream` as the recommended shared persistent data location, with inbox and jobs below it. Keep accepted memory separate in a harness-neutral folder in the same private Git repository. Preserve explicit `memory.writeDir` and `memory.readDirs` and per-harness configuration. Avoid silently relocating existing installations; preserve compatibility entry points where old manifests and installed commands need them.

Migrate live storage only after verifying no active/reserved work or other safety constraints prevent it. Preserve Git history, retained evidence, inbox contents and processed-session IDs. No paid batches, remote actions, access changes or reloads without specific need/permission.

## 4. File-by-file impact

- `clis/dream/*`: shared CLI, services, storage, evidence, readers, formatter, Pi backend, runner/worker and focused tests; package manifest and dependency metadata.
- `extensions/pi-dream/index.ts`, package and adapter tests: thin Pi integration and compatibility forwarding entry points where needed.
- `skills/dream/SKILL.md`: describe standalone ownership and configuration.
- `docs/pi-dream.md`, `docs/dream-claude-codex.md`, `docs/README.md`: architecture, installation, paths, tests and migration limits. Preserve unrelated index edits.
- Live configuration, executable link, shared data and private memory folder: inspect first; migrate only if safe. Never put private contents or paths in public files.
- External T3 Code setup script in the private dotfiles repository: dependency detection, installation and CLI linking must target `clis/dream`, not the legacy extension directory.

## 5. Risks and edge cases

- Outstanding jobs can retain old paths, review trees and running code; do not invalidate them.
- Moving a Git subfolder changes the tree prefix; retain accepted commit history and update evidence references carefully.
- Pi must still be installed/authenticated for consolidation. Reading memory and writing notes must work without it.
- Keep confirmations, evidence validation, session eligibility, locks and review/apply semantics unchanged.
- Old installed CLI links and manifest worker paths may refer to `extensions/pi-dream`.
- Concurrent agents/sessions can write notes. A live cutover must prevent split storage, not merely copy a snapshot.

## 6. Validation / testing

- Run standalone Node tests, including CLI help/context/note with Pi absent, session readers, batch confirmation and stand-in workers.
- Run existing runner/review/recovery/source tests at their new location and Pi adapter suites through the installed jiti loader.
- Check old compatibility entry points and explicit configuration/environment overrides.
- For any live migration compare memory bytes, inbox/job inventories and processed IDs, verify retained-source lookup and no-cost CLI/hook output. Do not launch a real model.
- Run `git diff --check` and `pre-commit run --all-files`. Record any unavailable/failed check.

## 7. Step-by-step execution checklist

- [x] Inspect architecture, readers and live configuration paths; confirm existing cross-harness access.
- [x] Extract standalone package and service API; no fake Pi UI remains in CLI.
- [x] Retain Pi integration and old CLI/worker path compatibility; existing behavior tests pass. The adapter injects its host session reader rather than searching PATH.
- [x] Inspect live jobs/history and record a safe migration decision. The user explicitly chose migration in this session after stopping other Dream writers. There were no active or ready jobs; the historical failed job uses an archived store and remains separate.
- [x] Update affected documentation and skill to match implemented behavior.
- [x] Correct the external T3 Code setup script after the user identified the missed integration. All three Dream paths now use `clis/dream`. Bash syntax/help checks and a disposable-HOME fixture passed for check-only mode, dependency installation, CLI linking, idempotence and real-file conflicts. No full live setup ran; ShellCheck was unavailable.
- [x] Run focused regression suites and repository hygiene checks: 94 Node tests, all three jiti suites, package dry-run, diff check and pre-commit passed. Independent review found one adapter PATH regression; it was reproduced, fixed, covered and retested.
- [x] Complete safe live migration and no-cost verification. A disposable fixture validated path translation, archived failed-store preservation, config symlinks, unchanged evidence and commit scope. Full recovery copies precede cutover. Accepted memory was moved within its existing private repository and committed with only the four Dream configs; unrelated settings edits were preserved. All 30 memory files, 376 existing notes, 47 jobs and processed IDs were verified unchanged apart from 90 operational path records. All four hooks pass, retained evidence lookup finds 960 sessions, and a check-all preview creates no job. Two durable notes were then successfully written to the new inbox.

## 8. Open questions / assumptions

- Accepted: Dream is the product/command name; `pi-dream` names only the adapter. Pi remains the consolidation worker harness.
- Accepted: inbox and jobs are shared persistent Dream state; memory stays private and separately versioned.
- Assumption: explicit per-harness config remains; moving source does not require a new shared config convention.
- Live migration safety was established and the user approved coordinated cutover. Recovery copies remain under the recommended private Dream backup location. Do not roll back over new inbox writes.
- Four retained-evidence coverage warnings remain; no missing evidence was invented or reconstructed. No real-model batch was run, and the interactive Pi adapter was not reloaded in this session.

Completed: 2026-12-26. The repository source changes remain uncommitted; the necessary memory move and four configs were committed only in the private memory repository.


### Session closeout

- No pull request or merge request was created for this work. Both repositories remain on `master`; the public extraction and private setup-script follow-up are uncommitted. There is no task merge to track. No remote changes were made during closeout.
- The Dream documentation already reflects the implementation. No ADR was added, in accordance with repository guidance.
- No relevant Beans store or task bean was found in either repository.
- No task worktree or task branch was created. There is nothing to remove. Keep uncommitted work, historical job data and recovery backups.
