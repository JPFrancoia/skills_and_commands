# Restore Jev four-model routing

Status: Complete — 2026-12-26.

## 1. Brief

Restore the Jev router used before the Astra-only change. The user wants Luna, Terra, Sol, and Astra as the four possible models again.

## 2. Current state / relevant context

Commit `e8bbdd6` replaced four-model selection with Astra 6.3 medium/high thinking. The working tree is clean. The router source, tests, and guide have no subsequent changes.

## 3. Proposed implementation

Restore the source, adjacent tests, and guide exactly from `e8bbdd6^`. Restore only the Jev entry in the documentation index so unrelated additions remain. This returns the previous model versions, classifier criteria, thinking passthrough, fallback, and continuation rules without redesign. Keep all completed plans as historical records.

## 4. File-by-file impact

- `extensions/pi-jev-router/pi-jev-router.ts`: restore Luna 6, Terra 6.1, Sol 6.1, and Astra 6.2 routing.
- `extensions/pi-jev-router/pi-jev-router.test.ts`: restore four-model regression tests.
- `docs/pi-jev-router.md`: restore the matching routing and setup guide.
- `docs/README.md`: restore the four-level guide description only.
- `plans/jev-four-model-rollback-plan.md`: record scope and verification.

## 5. Risks and edge cases

The restored router uses Astra 6.2, not 6.3. Classification failures retain the current model on continuations and use Sol for new requests. Only Astra continuations permit downgrades. Live sessions retain loaded code until reload. Do not change live settings or install packages.

## 6. Validation / testing

Run the adjacent test with the installed jiti loader and host aliases. It must pass all four choices, continuation transitions, fallback, retry, cancellation, and usage tests. Compare restored files byte-for-byte against the parent commit. Run `git diff --check` and `pre-commit run --all-files`. Do not make paid inference calls.

## 7. Step-by-step execution checklist

- [x] Identify the Astra-only commit and inspect the current and previous files.
- [x] Restore the previous router, tests, guide, and index entry.
- [x] Run relevant tests and hygiene checks; review the final diff.
- [x] Record results and reload instructions.

## 8. Open questions / assumptions

Assume “what we had before” means the exact version immediately before `e8bbdd6`, including its model versions and Astra-only downgrades. No blockers. No commit, installation, remote changes, or session reload is requested.

## Validation results

The restored adjacent test passes with Pi's installed jiti loader and host aliases. It covers all four model choices, the 16 continuation transitions, Astra-only downgrades, errors, history limits, retries, authentication fallback, cancellation, and usage recording. The source, tests, and guide match `e8bbdd6^` byte-for-byte. The index diff changes only the Jev description and retains subsequent unrelated entries.

`git diff --check` and `pre-commit run --all-files` pass. No live classification, model completion, installation, settings change, or session reload was performed. Reload open sessions with `/reload`; select `/model jev/auto` if needed. The earlier Astra-only plan remains as a historical record superseded by this rollback.

## Follow-up: Astra 6.3 — 2026-12-26

The user clarified that `very_complex` must use `openai-codex/gpt-6.3-astra`, not Astra 6.2. Updated the router mapping, all corresponding test cases, and the guide's model table. The other three models, classifier criteria, thinking passthrough, and continuation rules remain unchanged. This supersedes the exact-version assumption above; the restored files now differ from `e8bbdd6^` only in the Astra model ID.

Follow-up validation: the adjacent router test, `git diff --check`, `git diff --cached --check`, and `pre-commit run --all-files` pass. No live inference or reload was performed. Existing staged changes were left intact; the follow-up edits are unstaged.
