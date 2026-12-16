# Pi Dream orchestrator reasoning

## Brief

Use Terra for source extraction and Astra 6.3 with medium reasoning for orchestration. Keep personal model choices in Pi settings.

## Current state / relevant context

The original Dream settings selected Luna and Sol 6.2. The runner passed `--thinking high` to all workers. Both batches and targeted checks use consolidation.

## Proposed implementation

Record the optional `dream.orchestratorThinking` level with the job. Use it only for consolidation. This adds one setting but keeps model IDs separate from CLI flags and preserves the default for other installations.

## File-by-file impact

- `extensions/pi-dream/index.ts`: validate the level, show it in confirmations and save it with new jobs.
- `extensions/pi-dream/runner.mjs`: pass the level to Pi and include it in the consolidation input hash.
- `extensions/pi-dream/pi-dream.test.ts`: check settings validation, saved levels and confirmations for batches, checks and resumes.
- `extensions/pi-dream/recovery.test.mjs`: check worker arguments and retry behavior.
- `docs/pi-dream.md`: explain the setting and show an example.
- `~/.pi/agent/settings.json`: update only the approved Dream settings through the existing link.

## Risks and edge cases

Older manifests omit the level. Keep their input hashes unchanged. Reject invalid settings before a job starts. Do not change merge behavior or global Pi defaults.

## Validation / testing

Check the CLI arguments with local workers. Expect high for extraction and legacy jobs, and medium for configured consolidation. Reject changes to recorded reasoning on publication retry. Check both commands with isolated data, the installed model catalog, the live settings, the Dream tests and repository hygiene. Do not send a model request.

## Step-by-step execution checklist

- [x] Add regression checks that detect the forced level and missing hash input.
- [x] Implement and document the setting for batches and checks.
- [x] Update the live Dream configuration and verify the model and level for each role.
- [x] Run the Dream suites and repository checks.

## Open questions / assumptions

The user approved the live settings change. Terra means `openai-codex/gpt-6.1-terra` in the installed catalog. Keep the existing extraction reasoning level. No open questions.

## Completion

Completed on 2026-12-16. Both regression checks failed before the fix and passed after it. All 79 Node tests, the Pi extension suite, `git diff --check` and `pre-commit run --all-files` passed. The runner arguments matched the live settings. Offline Pi RPC reported Terra 6.1 at high and Astra 6.3 at medium. No live Dream job ran.
