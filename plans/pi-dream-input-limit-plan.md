# Pi Dream input limit

## Brief

Large sessions can exceed the model input limit before extraction starts. Bound the initial input and preserve the complete source for later reads.

## Current state / relevant context

`runner.mjs` sends the complete transcript. A transcript is the saved text from one session. The failed job sent 415,107 input tokens against a configured limit of 272,000 tokens. A token is a unit of text that a model processes. The source snapshot retains complete messages and stable entry identifiers. Existing tools can read those messages in pages.

## Proposed implementation

Keep small inputs unchanged. For large inputs, send a bounded preview with entry identifiers and clear instructions to read omitted text through the source tools. Keep source files and completion hashes unchanged. Report model stop reasons and failed input reduction in worker errors.

This approach reuses source tools instead of adding extraction workers. A preview can hide useful details. Preserve entry coverage where practical and require source reads before conclusions.

## File-by-file impact

- `extensions/pi-dream/runner.mjs`: bound extraction input and improve errors.
- Adjacent tests: cover large inputs, source access, failures, and recovery.
- `docs/pi-dream.md`: describe previews and error details.

## Risks and edge cases

Preserve source data, entry identifiers, and evidence checks. Handle many short entries and one very large entry. Do not silently cut a raw text prefix. Keep memory application behind its existing review boundary.

## Validation / testing

Check that small inputs remain unchanged. Check that large inputs stay within the chosen budget. Check source reads and evidence after clipping. Check worker errors when standard error is empty. Run focused recovery tests and the extension tests. Inspect the failed job without changing its saved records. Do not retry the live job in this change.

## Step-by-step execution checklist

- [x] Identify the failed input and retained completed sessions.
- [x] Implement bounded input and focused tests.
- [x] Update documentation and run checks.
- [x] Review the checked source change.
- [x] Check read-only recovery and record results.

## Open questions / assumptions

Use a conservative fixed text budget. Do not change model settings, credentials, accepted memory, or evidence rules. The installed extension uses the source checkout. Source installation requires a local merge into that checkout. A live retry can create candidate memory but cannot apply it automatically.

## Implementation note

The prompt limit is 120,000 UTF-8 bytes. A large prompt lists each source entry ID and role with a short preview. If the index cannot fit, the runner stops for manual review. Source snapshots and completion hashes do not change.

## Review and recovery results

The parent reviewed the source changes and test results. No independent review ran. All 75 Node tests and the complete adjacent extension test passed. The whitespace check and repository secret check passed.

The failed session's 1,582,937-byte transcript produces a 116,974-byte prompt. All 2,657 entry identifiers remain present. All 32 saved baseline files remain unchanged, including the 15 completion records. Read-only resume validation passed. No live worker started, and accepted memory did not change.

The configured package uses the original source checkout. The change takes effect there after the local merge. Use `/dream-resume 2026-11-23T14-27-28-307Z-cf3f8468` and confirm to retry the unfinished work. The resume command retains valid completed sessions. A live model retry remains unverified. Large previews can hide useful details, so workers must read the source entries.
