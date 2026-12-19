# BTW answers in long Freehand sessions

## Brief
BTW can show only the question and save a parent tool call as a reply. Use the context Freehand maintains and require a fresh side answer.

## Current state / relevant context
The latest failed BTW entry has the same usage as a parent tool call. BTW rebuilds raw history even after Freehand edits and scans backwards across the child question for an answer.

## Proposed implementation
Ask the active Freehand extension for an isolated copy of accepted messages via Pi's local event bus. This avoids reading editable files or depending on saved state formats. Keep normal history when Freehand is absent. Limit answer selection to the current submission and surface missing text as an error.

## File-by-file impact
Update pi-freehand.ts, btw.ts, their test coverage and the Freehand and BTW documentation. No settings or SDK changes.

## Risks and edge cases
Avoid pending edits, unrelated sessions, parent system/tool definitions and stale responses. Tangents remain independent. Preserve abort and retry behavior.

## Validation / testing
Use offline Pi fixtures for context, missing answers and success. Run both package suites, BTW typecheck and repository hygiene checks.

## Step-by-step execution checklist
- [x] Provide and consume the accepted snapshot for contextual requests.
- [x] Reject stale or empty answers and verify with fixtures.
- [x] Document and run checks.

## Open questions / assumptions
The exact provider failure was not logged. Assume a snapshot at a completed turn boundary is preferable to an in-flight partial tool exchange.

Completed 2026-12-19. Offline checks passed with the package SDK and with both extensions loaded together on Pi 1.10.0. The host no longer exports `piAI.Type`, so the SDK fixture uses plain object schemas. The original provider request was not replayed.
