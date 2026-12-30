# Dream large source index

## Brief

A Dream batch stopped after 20 of 49 sessions because one session's entry headings alone exceeded the extraction prompt limit. Add paginated entry discovery so the existing worker can inspect large sessions without increasing prompt limits or losing source entries.

## Current state / relevant context

`clis/dream/runner.mjs` sends transcripts up to 120,000 UTF-8 bytes. Larger transcripts become an index with previews, but the runner throws when the headings cannot fit. The reported job has three such sessions. Its immutable source snapshot and 20 completed extraction records remain intact. Source reads and searches already use bounded pages and extraction-session scoping.

## Proposed implementation

Keep full prompts and fitting indexes unchanged. For an oversized index, send the source session ID, entry count, and instructions to page a new `dream_source_list` tool. Offer listing in `dream_source_batch` too. Pages contain IDs, roles, timestamps, short previews, and continuation offsets. This avoids extra workers, snapshot changes, and arbitrary increases to prompt limits. It requires workers to page the index; existing time limits still apply.

## File-by-file impact

- `clis/dream/sources.mjs`: bounded listing and batch dispatch/budgets.
- `clis/dream/worker-extension.ts`: source-list tool and batch schema, using existing scoped snapshot loader.
- `clis/dream/runner.mjs`: enable listing for workers and add oversized-index fallback.
- `clis/dream/{sources,runner,recovery}.test.mjs`, `dream.test.ts`, and new `worker-sources.test.ts`: pagination, tool wiring, safe resume, unchanged source hashes.
- `docs/pi-dream.md`: implemented input fallback and source-list behavior.

## Risks and edge cases

- Many pages can take longer; no automatic paid rerun or timeout increase.
- Preserve order and all IDs across pages, including empty/legacy sessions.
- Reject invalid offsets and unavailable sessions; keep extraction scope unchanged.
- Previews are leads, not complete evidence. Read full relevant entries before conclusions.
- Preserve snapshots, completion records, and accepted memory. Do not modify the live failed job.

## Validation / testing

- Reproduce the failure with the retained snapshot using prompt construction only.
- Check full prompts and fitting indexes remain unchanged, and oversized indexes now produce bounded prompts.
- Page synthetic sources without duplicates/omissions; test Unicode, invalid pagination, scope, and batch budgets.
- Test the registered worker tools and resume with stand-in workers, no paid model calls.
- Rebuild prompts for all 49 retained sessions read-only and validate existing completion hashes.
- Run Dream Node suites, relevant TypeScript integration suites, `git diff --check`, and `pre-commit run --all-files`.

## Step-by-step execution checklist

- [x] Inspect the failed job and reproduce the index overflow without running models.
- [x] Implement bounded source listing and worker wiring.
- [x] Implement prompt fallback with regression coverage.
- [x] Document implemented behavior.
- [x] Verify suites, hygiene, and retained-job inputs; record results.

## Open questions / assumptions

- Assumption: retain one extraction worker per session and the existing 120,000-byte prompt limit.
- Resuming spends model quota. Leave the live job paused and provide the resume command after validation; ask before running it.
- No migration, installation, accepted-memory edits, or live configuration changes are needed.

## Completion — 2026-12-29

- Added 100-entry pages with 80-code-point previews; listing also works in source batches and shares their 16,000-character text budget. Listings do not create evidence-read receipts.
- Full prompts and fitting preview indexes retain their earlier behavior. Oversized indexes now receive paginated-discovery instructions, the source session ID, and entry count.
- Read-only validation of the reported batch constructed all 49 prompts within 120,000 bytes (largest: 119,320). Three sessions use paginated indexes. Every ID in those indexes was reachable in order. All 20 completed records passed transcript/findings hash and evidence validation.
- `node --test clis/dream/*.test.mjs`: 97 passed, none skipped.
- Host-loader suites passed: `worker-sources.test.ts`, `dream.test.ts`, `pi-dream.test.ts`, and `memory-folders.test.ts`. The shared integration test exercises listing through real Pi with a local test provider. No paid model calls.
- `git diff --check` and `pre-commit run --all-files`: passed.
- Independent reviewer found no issues.
- Live job remains failed and unchanged. No resume, installation, accepted-memory edits, or live configuration changes were performed. Live-model completion and extraction quality remain untested; the existing time limits still apply.
