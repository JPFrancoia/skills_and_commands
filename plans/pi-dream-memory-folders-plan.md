# Pi Dream memory folders

## Brief

Read memory from several folders and maintain one explicit destination. Track desktop memory in the existing private settings repository.

## Current state / relevant context

Dream assumes a standalone master repository. The live settings symlink points at a file with unrelated local edits. Applied jobs identify evidence by absolute path and commit.

## Proposed implementation

Separate prompt reads from the write target. Use Git's subdirectory support and a private index instead of a nested repository. Import the original history as a second parent to retain commit identities. This adds history to the private repository but keeps evidence usable.

## File-by-file impact

- `extensions/pi-dream/index.ts`: settings, prompt, batch targets and initialization.
- `extensions/pi-dream/store.mjs`: subtree publication, branch scope and conflicts.
- Adjacent tests and `docs/pi-dream.md`: configuration and shared repository workflow.
- Live settings, private memory subtree and local applied job paths: migrate without pushing.

## Risks and edge cases

Avoid staging other changes, importing job data, renaming shared branches, applying edits outside memory or losing evidence. Save the old repository and manifests locally. Leave a previously failed check separate from accepted history.

## Validation / testing

Exercise multi-folder indexing, standalone behavior, shared repository snapshots, review, conflicts and apply. Run Dream tests and hygiene checks. Compare trees, ancestry, settings and prompt against the live files without a model call.

## Step-by-step execution checklist

- [x] Confirm privacy, clean source, no active jobs and secret scan.
- [x] Implement configuration and Git isolation with tests and documentation.
- [x] Import memory and set live paths without unrelated changes.
- [x] Verify history, evidence, prompt and repository checks.

## Open questions / assumptions

No blocking questions. Explicit read folders control prompt indexing; omitted reads default to the write folder. Existing jobs keep their recorded destination except for migrated accepted evidence.

Completed 2026-12-21. The private import preserved all 28 files and 52 prior commits. Verified all 45 applied jobs against the new history and retrieved evidence for a sample job. The older failed check points to the local archive because its partial candidate uses the standalone tree. The live settings reader and prompt hook selected the new folder. No running session was reloaded.
