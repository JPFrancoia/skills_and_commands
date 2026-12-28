# Quota pace refresh synchronization

## Brief

Keep the quota bar and even-pace tick on the same refreshed data. The tick must not wait for a later paint to receive timing, or use an older direct-Codex reset while the footer shows newer quota data.

## Current state / relevant context

The quota extension calls `setStatus` before publishing its timing snapshot. The installed Pi runtime defers rendering, so reordering is defensive hardening, not a reproduced cause of persistent lag. The sidebar synchronously pulls that snapshot during painting. For direct Codex it ignores footer timing and uses a separately fetched weekly account quota, which does not follow the footer's minute refresh. Existing uncommitted sidebar token-total changes are unrelated and must remain intact.

## Proposed implementation

Publish timing before requesting a status redraw, clearing it if publication fails. Include a separate Codex weekly account meter in the existing session-scoped snapshot. When the status matches, use the newer weekly meter for direct Codex; retain the independent account request as fallback when the quota extension is absent or has no weekly data. Carry actual fetch completion timestamps through the provider cache and snapshot so cached data cannot override a newer manual account request. Independent review found this precedence issue in the initial implementation; timestamps preserve the existing manual-refresh behavior. Keep virtual models' lowest-percentage selection and redraw-time pace calculation unchanged. This adds one optional snapshot field but avoids another timer or provider request.

## File-by-file impact

- `extensions/pi-quotas-usage-status/format-status.ts`: optional Codex weekly meter on the existing snapshot.
- `extensions/pi-quotas-usage-status/pi-quotas-usage-status.ts`: publish both meters before status redraw and copy both on reads.
- `extensions/pi-quotas-usage-status/lib/quotas.ts` and `types/quotas.ts`: retain actual fetch completion times on cached successful results.
- `extensions/pi-quotas-usage-status/providers/providers.ts`: keep legacy labels but expose no meter duration for Codex windows without explicit numeric usage and duration, preventing inferred data from overriding valid account values.
- Both adjacent test files: synchronous publication, cache timestamp retention, malformed-window exclusion and refreshed direct/virtual timing regressions.
- `extensions/pi-sidebar/pi-sidebar.ts`: prefer matching fresh weekly data for direct Codex, preserving fallback.
- Quota README and `docs/pi-sidebar.md`: describe shared refresh and fallback behavior.

## Risks and edge cases

Never use a short-window meter for direct weekly Codex. Select weekly periods by duration, not slot or label. Review identified that parser defaults could invent a weekly window from an empty object; such windows retain their legacy footer formatting but supply no meter duration. Mismatched status, provider changes, errors, shutdown and failed publication must not expose stale timing. Copy both meters to isolate consumers. A cache read must not look newer than an actual direct request. A timestamp absent from older sources counts as unknown/old; new source packages must be reloaded together. Do not change provider calls, credentials, installed settings, tick resolution or unrelated token-total edits.

## Validation / testing

Run both adjacent suites using the documented installed jiti loader. Add tests that observe timing inside `setStatus`, update quota/reset together, refresh unchanged text without inconsistent percentages, preserve newer direct results across footer cache hits, and preserve direct Codex fallback and virtual tightest-window selection. Run `git diff --check` and `pre-commit run --all-files`. No live provider request or Pi reload is necessary.

## Step-by-step execution checklist

- [x] Inspect quota publication, sidebar selection and installed Pi rendering/event-bus behavior.
- [x] Add failing regression tests for publication ordering and direct Codex freshness.
- [x] Implement coherent snapshot publication and selection; pass both suites.
- [x] Update affected documentation and run repository hygiene checks.

## Open questions / assumptions

The requested refresh applies to current quota data, not movement proportional to usage: even pace depends on time, and a 14-cell weekly bar can retain the same tick cell across many refreshes. Preserve continuous redraw-time pace calculation and existing fallback behavior. No installation or live configuration change is authorized.


## Completion — 2026-12-28

Both adjacent jiti suites passed, along with `git diff --check` and `pre-commit run --all-files` (gitleaks). Regression checks cover first-frame refresh, unchanged-text timing, newer direct fetches, retained cache timestamps, malformed provider windows and meter isolation. No live Pi reload, installation, settings edit, provider request or model request was performed. The user's persistent-lag symptom was not reproduced live; publication ordering is defensive hardening, while direct Codex now uses the newest available weekly data for both fill and tick. A stationary cell can still be expected due to marker resolution.
