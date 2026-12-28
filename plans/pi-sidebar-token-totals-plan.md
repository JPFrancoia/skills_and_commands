# Sidebar conversation token totals

## Brief

Show cumulative input, output, cache-read and cache-write tokens below conversation cost. Users can distinguish total processing from the current context size.

## Current state / relevant context

The sidebar computes active-branch cost from assistant, tool, standalone usage, compaction and branch-summary entries. It already refreshes before responses persist and replays on reload, compaction and tree navigation. Pi's native session statistics sum the four token fields from these same usage sources.

## Proposed implementation

Extend existing session statistics with four token counters. Use Pi's recorded usage categories without adding cache reads to uncached input. Add two aligned rows: `tokens` with `in`/`out`, and `cache` with `read`/`write`. Reuse compact number formatting and wrapping. Keep cost accounting and child cost snapshots unchanged. Count child tokens only when attributed to usage records in this branch; do not infer tokens from child costs or add snapshots that would duplicate tool usage.

## File-by-file impact

- `extensions/pi-sidebar/pi-sidebar.ts`: aggregate valid token counts and render two rows.
- `extensions/pi-sidebar/pi-sidebar.test.ts`: accounting, invalid/missing usage, response timing, replay and width regression checks.
- `docs/pi-sidebar.md`: row meanings, accounting scope and reload instructions.
- This plan: record implementation and verification results.

## Risks and edge cases

Missing fields contribute zero; negative and non-finite values must not poison totals. Cache read/write remain separate from uncached input/output. Failed or aborted responses with reported usage still count. Detached child metrics can report cost without attributable tokens; disclose that limitation. Short terminals can show fewer lower sections after two added rows. Do not change installed packages or live settings.

## Validation / testing

Run the adjacent test suite with host jiti aliases. Verify source categories, missing/invalid counts, compact formatting, widths 20/40/53/80, pending responses, reload, compaction and active-branch changes. Inspect synthetic terminal fixtures without provider calls. Run `git diff --check` and `pre-commit run --all-files`.

## Step-by-step execution checklist

- [x] Inspect existing statistics, rendering, tests and Pi usage semantics.
- [x] Add token accounting and aligned display rows without changing costs.
- [x] Add and pass accounting, lifecycle and layout tests.
- [x] Inspect synthetic renders and update documentation.
- [x] Run hygiene checks and record results.

## Open questions / assumptions

Use existing active-branch semantics rather than all abandoned branches. Follow native Pi token categories and recorded usage; unavailable child tokens are not estimated. Two compact rows are a reversible layout choice. No live installation or reload is requested.

## Completion — 2026-12-28

The adjacent sidebar jiti suite, `git diff --check` and `pre-commit run --all-files` passed. Synthetic xterm renders at widths 20, 40 and 53 were inspected; the new rows use shorter label padding at narrow widths to keep values readable. Existing narrow cost wrapping is unchanged. Proof artifacts are in `/tmp/pi-sidebar-tokens-proof/`. Browser ProofShot is not applicable to this terminal UI; direct terminal capture was used instead. No live Pi reload, installation, settings change or provider request was performed.
