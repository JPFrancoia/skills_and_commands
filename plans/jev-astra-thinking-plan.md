# Jev routing by Astra thinking level

Status: Completed — 2026-12-18.

## 1. Brief

Use Astra 6.3 for all Jev requests. Route everyday work to medium thinking and complex work or repeated mistakes to high thinking.

## 2. Current state / relevant context

The router selects Luna, Terra, Sol or Astra 6.2 and passes through the selected thinking level. Its tests pass before the change. Pi lists `openai-codex/gpt-6.3-astra` and supports setting the thinking level per route.

## 3. Proposed implementation

Reuse the `routine` and `very_complex` criteria, replacing model references with thinking levels. Fold simpler tasks into routine. Use one authenticated model and change effort instead of ranking models. Reassess remaining work on each continuation, including after errors. This keeps Jev's judgment rather than introducing a new error counter, but still incurs a classifier call per check.

## 4. File-by-file impact

- `extensions/pi-jev-router/pi-jev-router.ts`: register two levels, map decisions to Astra thinking and limit fallback to this model.
- `extensions/pi-jev-router/pi-jev-router.test.ts`: verify decisions, transitions, prompts and fallback behavior.
- `docs/pi-jev-router.md` and `docs/README.md`: describe two-level routing and setup.
- `plans/jev-astra-thinking-plan.md`: record decisions and validation.

## 5. Risks and edge cases

Model identity no longer distinguishes routes. A stale response must not restore a different model or unsupported effort. Missing Astra access must fail clearly. A single tool error does not force high, and resolved issues should not keep it high.

## 6. Validation / testing

Run the adjacent test with Pi's jiti loader. Check both choices against opposite caller settings, all four continuation transitions, retry/direct behavior, missing access, classifier failure, cancellation and usage. Check the installed catalog, TypeScript declarations, `git diff --check` and `pre-commit run --all-files`. No paid requests.

## 7. Step-by-step execution checklist

- [x] Confirm baseline tests and local Astra model ID.
- [x] Update tests and verify they reject four-level routing.
- [x] Route only to Astra 6.3 medium or high and pass the tests.
- [x] Update the guide and index to match the router.
- [x] Review the diff and record validation results.

The updated test first rejected the original five advertised thinking levels. The adjacent test then passed with the two-level router. Strict TypeScript checks against Pi 1.10.0, local catalog checks for Astra 6.3 and `jev/auto`, `git diff --check` and `pre-commit run --all-files` passed. Classification was mocked; no live inference, installation or session reload was performed.

## 8. Open questions / assumptions

No blockers. Assume medium for an unclassified new request. On continuation failure, direct calls and retries, retain a valid Astra 6.3 level or use medium. Do not change live settings.
