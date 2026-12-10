# Plan: Show Freehand context edits in the sidebar

Completed: 2026-12-10.

## Brief

Replace the sidebar compaction count with accepted Freehand context edits. Automatic compaction is disabled in the user's Freehand setup.

## Current state / relevant context

The sidebar counts compaction entries on the active session branch. Freehand persists transcript snapshots but has no edit-history marker. It validates disk edits and rolls back edits rejected by the provider.

## Proposed implementation

Freehand will append one hidden `pi-freehand-context-edit` custom entry after a successful response accepts a pending context replacement. The sidebar will count these entries and show `📝 ctx edits` in place of `🧹 compactions`. Keep compaction cost accounting unchanged. Use existing session replay rather than adding shared state or dependencies.

## File-by-file impact

- `extensions/pi-freehand/pi-freehand.ts`: record accepted edits without adding model context.
- `extensions/pi-freehand/pi-freehand.test.ts`: verify acceptance, rejection, no-op edits, reload, fork, tree selection, and manual compaction.
- `extensions/pi-sidebar/pi-sidebar.ts`: count edit markers and replace the displayed metric.
- `extensions/pi-sidebar/pi-sidebar.test.ts`: verify counting, replay, and aligned rendering.
- `docs/pi-sidebar.md` and `docs/pi-freehand.md`: describe counting and historical limits.

## Risks and edge cases

Invalid edits and provider input rejections must not count. Network failures and aborts leave an edit pending until a successful response. Multiple writes before one accepted request count as one replacement. Existing sessions lack markers for historical edits. Branch selection excludes abandoned edits. Manual compaction must not erase the count.

## Validation / testing

Both adjacent suites must pass with Pi's installed jiti loader. Use the synthetic provider to verify the real request path without network calls. Inspect terminal rendering and check width limits. Run `git diff --check` and `pre-commit run --all-files`. Browser ProofShot does not apply to the terminal interface.

## Step-by-step execution checklist

- [x] Inspect extension code, documentation, and passing baseline tests.
- [x] Record accepted edits and replace the sidebar metric with regression tests.
- [x] Verify the synthetic request path and terminal rendering.
- [x] Update documentation and run repository hygiene checks.

## Open questions / assumptions

Count accepted context replacements, not shell writes or failed attempts. Start historical counting at this update instead of inferring edits from old snapshots. Do not modify live settings or request paid inference.

## Results

- Both adjacent jiti suites passed. Regression tests failed before implementation and passed afterward.
- Covered no-op and invalid edits, provider rejection, timeout, abort, length-limited replies, system-only edits, reload, resume, forks, branch selection, and manual compaction.
- A length-limited reply confirms acceptance of input context even when output is incomplete. Existing Freehand acceptance behavior stays unchanged. Independent review accepted this distinction and reported no remaining findings.
- Real Pi fullscreen verification used an isolated synthetic provider. The sidebar changed from zero edits to one and kept one after `/reload`.
- Inspected terminal screenshots under `/tmp/pi-sidebar-context-edits-proof/`. Changed the icon to `📝` after the first pencil icon rendered at the wrong width in xterm.
- Updated `docs/pi-sidebar.md` and `docs/pi-freehand.md`. No new documentation page was needed.
- `git diff --check` and `pre-commit run --all-files` passed.
- No live settings or real provider requests were used. Unrelated `extensions/pi-sensitive-guard/` files were left untouched.

