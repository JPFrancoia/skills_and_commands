# Pi Dream large worker events

## Brief

Use Sol 6.2 for Dream orchestration and complete a live memory check. Fix the log reader so repeated conversation history cannot stop a valid worker.

## Current state / relevant context

The live settings select `openai-codex/gpt-6.2-sol` for `dream.orchestratorModel`. Extraction still uses Luna. No repository defaults changed.

Job `2026-12-03T16-46-42-306Z-b10e10e9` selected all 27 accepted memory files. It retained sources from 846 sessions. It reviewed all 403 passages and completed the comparison.

The initial live trial failed after 38 minutes and 14 seconds. It reviewed 8 of 27 files and recorded 132 of 403 passage outcomes. It proposed changes to five files. The worker emitted a 5.4 MB `agent_end` event with 603 messages. An event is one JSON record in worker output. The reader rejected the record because its buffer exceeded 4 MiB. Accepted memory stayed unchanged. Dream did not publish a review branch.

## Accepted implementation

The runner uses the assistant `message_end` event as the final response. It uses this response instead of repeated history in a later `agent_end` event. It can discard an oversized `agent_end` history after it checks the complete record.

The runner calculates a SHA-256 digest for the large `agent_end` record. A digest is a value calculated from data. The runner compares this digest with the preceding `message_end` events. It refuses any mismatch. Different serialization or event order can fail, even when the data has the same meaning. The 4 Mi-character limit counts JavaScript string characters, not bytes. Other oversized events still fail. The runner keeps the complete raw log on disk. Workers that emit only `agent_end` still work.

The change keeps process deadlines, tool-call deadlines, argument limits, whitespace limits, and failure checks. It also requires a complete terminal event and process exit. Retries clear prior final responses. Incomplete terminal frames do not count as success.

## File-by-file impact

- `extensions/pi-dream/runner.mjs`: bounded event handling and final-response tracking.
- `extensions/pi-dream/runner.test.mjs`: large history, framing, completion, and failure regressions.
- `docs/pi-dream.md`: implemented event handling and its limits.
- This plan: decisions and check results.
- Live settings and the existing trial job: preserved the selected models and resumed saved work.

## Risks and edge cases

A completed assistant response does not prove that the worker finished. Keep terminal-event and process-exit checks.

A retry must clear the previous final response. A later failure must not reuse earlier success.

Output can split between UTF-8 characters or contain Unicode separators. Split records only at LF.

Unknown oversized events must still fail. Tool-call limits must remain active.

A truncated terminal record must not count as success. Keep all output in the raw log.

## Validation / testing

Tests cover large history, bounded buffering, split chunks, Unicode text, CRLF, failure responses, retry reset, incomplete terminal frames, legacy `agent_end` workers, and oversized other events. Two new regression tests failed before the update.

A replayed real 42 MB log failed with the old reader and passed with the new reader. All 79 Node tests passed. The full `pi-dream.test.ts` suite, syntax checks, and hygiene checks passed. Independent review found two defects in the first reader change. The updated reader fixed both defects and passed a second review.

The user approved one live resume. The real `/dream-resume 2026-12-03T16-46-42-306Z-b10e10e9` command created `attempt-X5ufFa`. It reused 132 saved passage outcomes and the five prior changed files. The worker reached its one-hour limit at 296 of 403 passages. It inspected 19 of 27 files. The combined comparison remained incomplete.

The partial candidate changed nine files and moved or deleted no files. Its 27 files grew from 132,442 to 133,144 bytes. One edit replaced repeated phone-vault precautions with a link to existing memory. Dream did not publish a review branch. Accepted memory stayed clean at `9ac20eb4becb8ffab11834ac9d061fc7f5bd9c92`.

The user then approved further resumes until the existing review finished. The final worker attempt, `attempt-WVG22f`, completed in about 36 minutes and 34 seconds. It reused 296 saved outcomes and earlier edits. The job reached `ready`, reviewed 27 of 27 files and 403 of 403 passages, completed the comparison, and closed 105 searches.

The final outcomes were 274 supported, 17 corrected, 64 unsupported, and 48 nonfactual. The proposal changed 11 files. It changed no file count: the candidate had 27 files before and after. Its size grew from 132,442 to 134,609 bytes. One edit replaced a duplicate phone-vault paragraph with a link. The real `/dream-review` command generated `/home/djipey/.pi/agent/dreams/jobs/2026-12-03T16-46-42-306Z-b10e10e9/diff.md`.

The review branch is `dream/2026-12-03T16-46-42-306Z-b10e10e9` at `963494250c3f1bccfc344b3fbd21c322cf14fc98`. Main independently verified the ready job, full passage coverage, current comparison, complete review, and 105 closed searches. Accepted memory stayed clean on `master` at `9ac20eb4becb8ffab11834ac9d061fc7f5bd9c92`. No changes were staged or applied.

There were three attempts. The first failed on event size, and the second reached its one-hour limit. The final attempt completed the review. The older Terra check used different input, so it does not support a comparison of model quality.

## Step-by-step execution checklist

- [x] Change only the live orchestration setting and run initial checks.
- [x] Run the live check and identify the event-size failure.
- [x] Obtain approval to fix the reader and resume saved work.
- [x] Reproduce the failure and implement the bounded reader fix.
- [x] Run regression checks and pass an independent review.
- [x] Update affected documentation with implemented behavior.
- [x] Resume the existing job until its combined review finishes.
- [x] Publish the review branch and generate the review file. Do not apply the proposal.

## Completion status

Completed on 2026-12-03. The review branch and diff are ready for human review. Accepted memory remains unchanged. The Sol result does not prove better consolidation than Terra because the two checks used different input.

## Preserved historical results

The initial attempt failed after 38 minutes and 14 seconds because the reader rejected an oversized event. The first resume reached its one-hour limit at 296 of 403 passages. These failures remain part of the job history; neither blocks the completed review.

The first resumed results remain in `/tmp/pi-dream-sol62-trial/resume-summary.json`. Final run evidence is in `/tmp/pi-dream-sol62-completion/`. The final worker report is `/home/djipey/.pi/agent/sessions/--home-djipey-informatique-ai-skills_and_commands-extensions-pi-dream--/subagent-artifacts/a698813f-45d6-4b20-94bd-c4f205ca97bc_worker_output.md`.

The installed package points at this checkout. No installation ran. Accepted memory did not change.

Preserve unrelated uncommitted work. Do not change credentials, source snapshots, old attempt files, evidence rules, or model selection for existing jobs.
