# Quota even-pace marker

## Brief

Add a white tick to the existing sidebar quota bar. It shows how much quota should remain with even use until reset, so users can compare their remaining quota with the time left.

## Current state / relevant context

`pi-quotas-usage-status` supplies quota text but draws no bar. `pi-sidebar` draws one remaining-quota bar: direct Codex weekly account data wins; otherwise the lowest percentage in the quota status wins. Provider windows already contain reset times and durations, which footer formatting currently drops.

## Proposed implementation

Keep the footer text unchanged. Expose the current displayed percentage window and its timing through a synchronous, session-scoped event-bus snapshot, following the Freehand snapshot pattern. Request it when the sidebar paints. Match the snapshot to its footer text to prevent mixing data sources. Direct Codex uses its own weekly duration and reset instead.

Compute expected remaining as `100 * (reset - now) / duration`. Clamp it to 0–100 and replace one bar cell with a white vertical tick; do not widen the bar. Omit the tick without valid timing or after reset. This avoids estimating periods from labels or rounded countdown text. It adds a small connection between extensions, but neither extension requires the other at runtime.

## File-by-file impact

- `extensions/pi-quotas-usage-status/format-status.ts`: select the same percentage-only window that controls the sidebar; define its snapshot data shape.
- `extensions/pi-quotas-usage-status/pi-quotas-usage-status.ts`: retain duration and serve current snapshots; clear them with status changes, errors, shutdown and provider changes.
- `extensions/pi-sidebar/pi-sidebar.ts`: request the snapshot, retain actual direct-Codex duration, calculate and render the tick.
- Both adjacent test files: deterministic timing, selection, lifecycle, no-data behavior and layout checks.
- Quota README, `docs/pi-sidebar.md`, `docs/README.md`: document implemented behavior and reload needs.

## Risks and edge cases

Unknown or invalid reset times/durations must not produce a guessed tick. Review found that Synthetic weekly credits expose a partial daily regeneration instead of a full reset; suppress that window's duration for the meter without skipping its fill or borrowing another window's timing. Expired data must not imply a fresh window. Multiple windows must use the same window for fill and tick, including rounded-percentage ties. Start/end ticks stay inside the fixed bar width. Virtual routing and direct Codex must not mix windows. Plain-text/legacy quota sources keep their existing bars without a tick.

## Validation / testing

Run both adjacent test suites with Pi's installed jiti loader. Check frozen start, midpoint, near-reset and expired times; invalid numbers; currency/count-only windows; provider and session changes; snapshot isolation; direct and virtual models; narrow and normal terminal widths. Inspect synthetic terminal renders without model requests. Run `git diff --check` and `pre-commit run --all-files`.

## Step-by-step execution checklist

- [x] Inspect quota/status/sidebar behavior and agree marker location.
- [x] Add timing snapshot and confirm it follows current footer lifecycle.
- [x] Render a fixed-width white tick using timing for the selected quota window.
- [x] Add and pass focused regression and layout tests.
- [x] Inspect terminal output, update documentation and run hygiene checks.

## Open questions / assumptions

User chose the existing sidebar bar, not a new footer bar. Retain the existing single-bar selection and colors. A terminal cell approximates the tick position; missing or expired timing hides it. No live installation or settings changes are authorized or needed.


## Completion — 2026-12-26

Both adjacent jiti suites passed. `git diff --check` and `pre-commit run --all-files` passed. Synthetic xterm renders were inspected for slower/faster use, period start and expired timing; artifacts are in `/tmp/pi-quota-pace-proof/`. Independent review found the Synthetic partial-refill mismatch, which was corrected with parser-to-meter regression coverage. No live Pi reload, installation, settings edit, model request or provider request was performed.
