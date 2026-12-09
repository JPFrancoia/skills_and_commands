# Freehand trial isolation plan

Status: Completed — 2026-12-08

## 1. Brief

Remove `codemode` from the Freehand trial. Stop Pi from automatically replacing history with summaries. Keep normal Pi and its settings unchanged.

## 2. Current state / relevant context

The launcher loads the context editor but leaves Pi automatic compaction active. The Sol 6.1 trial recorded three compactions and no model context edits. Both the launcher defaults and the personal configuration include `codemode`.

Pi exposes a `session_before_compact` hook. Its `reason` distinguishes manual, threshold, and overflow compaction. Cancellation stops summary generation and automatic retry. On overflow, Pi can omit the failed assistant attempt before this hook runs.

## 3. Proposed implementation

Load a small compaction guard only through the trial launcher. Cancel threshold and overflow compaction. Keep manual `/compact` available. Tell the model that Pi does not automatically summarize history in this trial.

Remove `builtin:codemode` and the `codemode` tool from the launcher defaults, example configuration, and personal configuration. Keep other tools and extensions unchanged.

The hook avoids shared settings changes. It does not disable the compaction engine itself. Pi can still show a cancelled compaction notice. A separate settings directory adds resource and authentication setup, so this change does not use that approach.

## 4. File-by-file impact

- `extensions/pi-freehand-context/pi-freehand`: load the trial guard and remove the default codemode entries.
- `extensions/pi-freehand-context/trial.ts`: cancel automatic summaries and explain the trial behavior to the model.
- `extensions/pi-freehand-context/pi-freehand-context.test.ts`: check cancellation, manual compaction, prompt text, and launcher arguments.
- `extensions/pi-freehand-context/config.example.sh`: remove codemode.
- `~/.config/pi-freehand/config.sh`: remove codemode from the installed personal trial.
- `docs/pi-freehand-context.md`: document the guard, limits, and restart requirement.

The package entry point stays unchanged. Normal Pi users of the context editor do not load the trial guard.

## 5. Risks and edge cases

- Without automatic summaries, a model that does not shorten context can reach a provider limit.
- Pi can omit a failed assistant attempt before overflow cancellation. Successful history stays intact.
- Manual `/compact` remains an explicit user action.
- Existing sessions need a restart to load the new launcher arguments. Existing summaries stay in their history.
- Removing codemode removes its route to tools that do not have a direct declaration.

## 6. Validation / testing

Run the adjacent extension test and shell syntax checks. Check launcher arguments with a fake `pi` executable. Cover default and personal configurations.

Run real offline RPC startup without a prompt. Check that codemode is absent and the trial guard loads. Use the SDK with network requests blocked to check threshold cancellation, overflow cancellation, manual compaction, reload, and context editing. Check normal Pi settings and model metadata for changes.

Run `git diff --check` and `pre-commit run --all-files`.

## 7. Completed work and validation

- [x] Inspect the trial, compaction API, and failure records.
- [x] Add the trial guard and remove codemode from trial configurations.
- [x] Update the trial documentation.
- [x] Add focused tests and check the real session path.
- [x] Record validation results and run repository hygiene checks.

The adjacent jiti test passed. It covered the context-edit hook, launcher arguments, trial guard cases, and package isolation.

`bash -n` passed for the launcher, example configuration, and personal `~/.config/pi-freehand/config.sh`.

Network-blocked SDK checks passed. Real `AgentSession` threshold and overflow paths called no summary generator and added no history entries at the guard. Reload kept cancellation active and Sol 6.1 at 64,000 context tokens. Manual `/compact` worked with a synthetic summary. The standalone package control generated an automatic summary, and Sol stayed at 500,000 context tokens.

A real offline RPC startup passed with a temporary read-only probe. It exposed exactly `bash`, `web_search`, `fetch_content`, `get_search_content`, and `dream_note` to the model. It did not register `codemode` or `subagent`. No prompt command was sent.

The shared `settings.json`, `models.json`, and `auth.json` bytes stayed unchanged. `git diff --check` and `pre-commit run --all-files` passed.

These checks did not use a live model task or an interactive TUI. The manual compaction test used a synthetic summary. The guard cancels automatic summary requests at the hook. It does not disable the full compaction engine. Pi can still omit a failed assistant attempt before overflow cancellation.

## 8. Open questions / assumptions

The request applies to the separate Freehand trial, not normal Pi. Manual compaction remains available. Use new sessions for a clean trial without existing summaries.
