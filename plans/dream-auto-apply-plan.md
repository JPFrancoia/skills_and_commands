# Dream automatic apply

## Brief

Dream should update accepted memory when a batch completes, without a separate apply command. Starting or resuming a batch authorizes both its model work and automatic acceptance after validation.

## Current state / relevant context

The shared runner publishes a `dream/<job-id>` branch and stops at `ready`. The Pi adapter and standalone CLI expose a separately confirmed apply operation. Git safety checks, conflict workers, processed-session tracking, and branch cleanup already exist. Uncommitted source-index work predates this task and must remain intact.

## Proposed implementation

Move acceptance into the runner after publication and after conflict resolution. Serialize acceptance with the shared state lock, but release it during model work. Keep clean-memory, master-branch, evidence, and selected-file checks. Remove the public Pi and CLI apply commands. Keep review as an optional audit of accepted changes. Permit confirmed resume of old ready jobs and failed acceptance without repeating completed model work. Do not sweep or apply existing jobs merely by loading the extension or checking status.

## File-by-file impact

- `clis/dream/store.mjs`, `service.mjs`, `runner.mjs`: shared safe acceptance, runner completion/recovery, confirmation and audit behavior.
- `extensions/pi-dream/index.ts`, `clis/dream/cli.mjs`: remove apply command registrations and describe automatic completion.
- Adjacent Node and TypeScript tests: update old lifecycle expectations and test automatic acceptance and failures.
- `docs/pi-dream.md`, `docs/dream-claude-codex.md`, `skills/dream/SKILL.md`: describe implemented workflow and authorization.

## Risks and edge cases

Concurrent batches can move master or conflict; no shared state lock may be held during paid conflict resolution. Dirty memory or a wrong checked-out branch must fail without losing candidates or notes. Empty jobs must still record processed sessions. Retain evidence and accepted commits; delete only the accepted temporary branch. Review must work after that branch is gone. Failed apply must resume without rerunning extraction or consolidation. Existing ready jobs require an explicit resume, not a passive migration.

## Validation / testing

Use disposable Git repositories and stand-in workers, not paid models or live memory. Check successful changed/empty jobs, checks and resume, clean/conflicted concurrent merges, dirty/wrong-branch refusal, tracking and cleanup, accepted-job review, removed commands, and confirmation text. Run core Node and host-loader integration/adapter suites, `git diff --check`, and `pre-commit run --all-files`.

## Step-by-step execution checklist

- [x] Inspect shared lifecycle, CLI, adapter, docs, and prior changes.
- [x] Implement automatic acceptance and safe recovery/auditing.
- [x] Remove public apply commands and update confirmation messages.
- [x] Update regression suites and add automatic acceptance coverage.
- [x] Update workflow documentation and skill.
- [x] Run validation and independent review; record results.

## Open questions / assumptions

- Automatic acceptance covers new batches, targeted checks, and explicitly resumed jobs; it does not start scheduled dreaming.
- Existing ready jobs can be accepted with confirmed resume. No live jobs, memory, settings, or installation are changed in this task.
- Start/resume confirmation remains because model work has a cost. It now explicitly authorizes memory writes and consumption of the batch's notes.


## Implementation and validation — 2026-12-30

- The runner applies validated batches and targeted checks automatically, including worker-resolved conflicts. Public Pi and CLI apply commands were removed. Start/check/resume confirmation explains automatic acceptance. Old ready jobs, including version-1 jobs without transcript metadata, use confirmed resume; passive commands do not apply them.
- Acceptance validates the proposed and final merged selected-file scope. Git rename merges cannot silently redirect a selected correction to another file.
- Acceptance records its exact commit and pre-acceptance base before fast-forwarding. Interrupted tracking resumes against that original commit, even after later batches advance master. A real Git reference-transaction hook regression verifies the checkpoint before master moves.
- Review audits retained commits after branch cleanup. Cleanup warnings appear in status. Clean-memory/master guards, retained candidates and evidence, note consumption, processed-session tracking, and expected-tip branch deletion remain.
- Added `clis/dream/auto-apply.test.mjs` with 13 regressions. Existing lifecycle integration tests now expect automatic acceptance. Preserved all pre-existing source-index changes.
- Final checks: `node --test clis/dream/*.test.mjs` passed 110 tests with none skipped; host-loader `dream.test.ts`, `worker-sources.test.ts`, `pi-dream.test.ts`, and `memory-folders.test.ts` passed. `git diff --check` and `pre-commit run --all-files` passed.
- No paid model calls, installation, reload, live job resume, or accepted-memory changes were performed. Tests use disposable repositories and stand-in workers. Live-model quality and activation were not tested.

### Files changed for this task

- `clis/dream/cli.mjs`, `service.mjs`, `store.mjs`, `runner.mjs`.
- `clis/dream/auto-apply.test.mjs`, `cli.test.mjs`, `dream.test.ts`, `harness.test.mjs`, `recovery.test.mjs`.
- `extensions/pi-dream/index.ts`, `pi-dream.test.ts`.
- `docs/pi-dream.md`, `docs/dream-claude-codex.md`, `skills/dream/SKILL.md`.
- `plans/dream-auto-apply-plan.md`.

Completion: 2026-12-30. Independent follow-up review found no remaining issues after the recovery and scope regressions were fixed.
