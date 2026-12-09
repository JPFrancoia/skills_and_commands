# Freehand transcript control plan

Status: Completed — 2026-12-08

## 1. Brief

Give the Freehand trial control of its full conversation. Move supporting instructions into editable messages, allow full message-list edits, disable automatic compaction for the session, and restore accepted context after an invalid edit. Keep normal Pi and the standalone context-editor package unchanged.

## 2. Current state / relevant context

The completed Sol trial made 26 context edits across five batches and recorded no compaction. The current editor can only remove or replace existing messages. Project instructions, skill lists, and extension sections stay in the fixed system prompt.

The launcher starts the native Pi CLI. The trial guard cancels summary creation, but native overflow recovery can remove a failed attempt before that guard runs. The CLI has no session-only settings override. The public SDK accepts a settings manager and exposes the native interactive and RPC modes.

Installed Freehand 0.1.3 keeps supporting context in an initial user message. Its transcript file contains the complete editable message list. It keeps a last accepted copy and can restore that copy after a provider input rejection. Automatic compaction is off by default.

## 3. Proposed implementation

Use a small SDK entry point for the trial launcher. Load normal settings and resources through a settings wrapper. Its public getters always report automatic compaction as disabled, and its compaction toggle does nothing. Other methods use the normal settings manager. This policy survives reload, session replacement, and settings saves. Preserve interactive mode, RPC, model selection, tools, and session resume. Do not patch installed Pi code or shared settings.

A first implementation used `applyOverrides`. Source inspection showed that `SettingsManager.save()` discards these overrides. The wrapper closes that gap without changing the installed class or shared settings. The SDK entry point reuses named CLI helpers shipped with Pi 1.8.0. Other versions are not checked.

Replace the launcher's trial guard with a full-transcript editor. Keep the standalone package entry point on its existing `context_edit` implementation. The trial editor will use `context_with_system` to send its ordered message list with a minimal leading system message and the current tool declarations.

Copy supporting prompt sections into an editable user message without rewriting their contents. Keep required repository instructions in that initial copy. Keep the fixed prompt and tool declarations outside the editable file, as Freehand does.

Store versioned editor state in custom session entries. Track the source frontier, which is the last native session entry already processed. Append only new eligible messages after that entry. This prevents deleted messages from returning. Restore state from the active branch on resume, reload, fork, and tree navigation.

Accept additions, removal, reordering, text, tool calls, and inline image content in Pi's message format. Validate the complete proposed list before replacing current context. Reject malformed messages and broken tool-call pairs without changing accepted state. Keep current-turn messages after edits of an earlier snapshot.

Keep a last accepted context while an edit awaits a provider response. Restore it after an explicit provider input rejection. Do not roll back on network errors, rate limits, cancellation, or an ordinary length stop. Do not add an automatic retry that can repeat tool effects. Record the recovery for the next request.

This approach is larger than a cancellation hook, but it controls native compaction before recovery starts. A separate agent directory can lose normal credentials and resource behavior. A patch to installed Pi is not portable.

## 4. File-by-file impact

- `extensions/pi-freehand-context/pi-freehand`: start the SDK entry point and load only the trial editor, not both editors.
- `extensions/pi-freehand-context/cli.mjs`: create the trial runtime through public SDK APIs and start the native mode.
- `extensions/pi-freehand-context/cli.test.ts`: cover settings isolation, CLI arguments, reload, and session replacement.
- `extensions/pi-freehand-context/trial.ts`: own full transcript state, prompt projection, validation, and recovery.
- `extensions/pi-freehand-context/trial.test.ts`: cover all four behaviors and state transitions.
- `extensions/pi-freehand-context/pi-freehand-context.ts`: expose a shared meter helper only if required. Preserve standalone behavior.
- `extensions/pi-freehand-context/pi-freehand-context.test.ts`: preserve legacy editor tests and update launcher assertions.
- `extensions/pi-freehand-context/SYSTEM.example.md` and `config.example.sh`: change only if the new runtime requires it.
- `docs/pi-freehand-context.md` and `docs/README.md`: explain the two editor modes, file format, recovery, and session-only settings.
- This plan: record accepted decisions and completed checks.

The installed `~/.local/bin/pi-freehand` link already points to the repository launcher. No normal Pi settings change is required. Preserve the existing personal extension list and Sol context override unless a direct compatibility problem requires a change.

## 5. Risks and edge cases

- Invalid message order, broken tool pairs, or unsupported image data can cause provider rejection.
- Rate limits and network failures must not discard valid edits.
- Reload, branch changes, repeated message text, and edits during tool execution must not restore removed messages or lose new user input.
- Tool declarations must match executable tools. Keep them outside model-editable data.
- Removing optional instructions from context must not alter files or disable tool safety controls.
- Context token counts remain estimates after a request-time rewrite. Report this limit instead of using the native full-history count as the edited-context size.
- Existing sessions can contain old summaries and legacy context edits. Do not undo them.
- Other context managers can conflict with the trial editor. Do not run both editors together.
- SDK startup must preserve project trust checks. Do not load untrusted project resources as a shortcut.

## 6. Validation / testing

Success requires all four behaviors in a real SDK session with a synthetic provider and network access blocked:

- Supporting instructions appear once in editable context and no longer occupy the fixed system prompt. Their supplied wording remains unchanged.
- Added summaries, reordered messages, removals, and valid images reach the next provider request. Current-turn messages survive. Removed messages stay removed.
- Threshold, overflow, and length cases create no automatic summaries or native omission entries. Reload and session replacement retain the disabled setting. Manual compaction stays an explicit user action.
- Invalid JSON and broken message pairs leave accepted state intact. Explicit provider input rejection restores the last accepted context. Network errors, 429, abort, and length cases do not trigger rollback.

Cover resume, reload, fork, branch selection, duplicate text, malformed state, and recovery after restart. Keep the raw session history. Run the unchanged standalone editor tests as a control.

Run the actual launcher in offline RPC mode without a prompt. Check tools, Sol metadata, and compaction settings. Check interactive startup with a terminal where available. Do not send a live model request. Compare shared settings, model, and authentication files before and after checks.

Run adjacent tests with the installed jiti loader. Run shell syntax checks, `git diff --check`, and `pre-commit run --all-files`.

## 7. Step-by-step execution checklist

- [x] Inspect the finished trial, installed Freehand, and public Pi APIs. Record the design and success checks.
- [x] Implement the SDK entry point. Preserve the documented trial startup and session paths. The launcher uses the installed Pi host from `PI_HOST_DIR` or `npm root -g`. It keeps native interactive and RPC modes, session options, resource loading, and project trust checks. The compaction wrapper replaces `applyOverrides` because `SettingsManager.save()` resets overrides. It does not patch the installed package.
- [x] Implement full transcript projection, validation, persistent state, and recovery. Focused tests pass. The trial moves supporting prompt text into editable user messages and stores state in `freehand-transcript-v1` records. It validates message roles, inline base64 images, and tool-call pairs. Tests cover edits, broken pairs, rollback, new user input, pending state, duplicate text, concurrent disk edits, resume, fork, branch selection, and raw-history preservation.
- [x] Run synthetic SDK checks and the real launcher path. Check normal Pi isolation. Synthetic tests block `fetch` and make no live model request. Real RPC and native interactive startup pass. Trial RPC reports context window `64000` and automatic compaction `false`. Normal Pi with `-ne` reports `500000` and `true`. Shared settings and authentication files stay unchanged, and `models.json` remains absent.
- [x] Update documentation and complete repository hygiene checks. Documentation describes both editor modes, transcript editing, recovery, compaction, and known limits. The documented jiti command runs all three adjacent tests. Shell syntax, Node syntax, `git diff --check`, and `pre-commit run --all-files` pass.

Final checks used no live model request. The personal launcher exposed exactly `bash`, `web_search`, `fetch_content`, `get_search_content`, and `dream_note`. It reported Sol 6.1 at 64,000 context tokens and automatic compaction disabled. Network-blocked RPC startup emitted no extension errors after theme initialization moved before RPC extension binding. MCP still reports that its deferred tools are unavailable without codemode or tool search. This warning follows the existing tool choice.

A terminal check opened the native `--resume` selector, selected a saved session, and exited cleanly with Ctrl+D. Native terminal auto-resume registration stays off because its command starts ordinary Pi. Use `pi-freehand` to resume trial sessions.

The SDK tests also checked manual compaction with a synthetic summary. The editor reset to that summary, then retained the saved context across actual resumed and forked provider requests. A separate check rejected a transcript while the file changed during the request. The accepted context returned before the next turn, and no extra provider request ran.

## 8. Open questions / assumptions

The user approved all four behavior changes. This request does not approve a separate ban on delegation or removal of optional personal extensions. Keep those choices unchanged.

Use Pi's message format in the editable file, not provider-specific request JSON. Keep the fixed prompt and tools outside that file. Preserve the existing temporary file location and private permissions.

Input rejection recovery restores context for the next request. It does not silently repeat the failed request. This is a deliberate safety difference from Freehand's immediate retry.

The session file is the durable source after restart and branch selection. A clean shutdown saves pending file edits first. Edits made to the temporary file while Pi is closed do not override saved session state.

Manual compaction uses native raw history, not the edited projection. Its summary can include text that the model removed earlier. The estimated meter excludes image data and does not include child-process costs.

Any unsupported CLI feature must produce a clear error or retain its existing safe native route. Do not silently ignore an option. Record any remaining limitation before completion.

## 9. Follow-up: editable system prompt

Status: Completed — 2026-12-09. The completed work above remains a record of the first implementation.

Keep Pi as the host for its UI, extensions, model selection, and session storage. Expose a reduced set of tools and a meter. Give the model control of all model-facing prompt text, including the current fixed system prompt and text supplied by extensions. Keep executable tool declarations consistent with the tools Pi actually exposes.

Do not automatically summarize or silently restore content that the model removed. Retain explicit recovery for invalid edits and provider input rejection. The exact implementation must account for provider requirements and Pi's system-message handling.

Success requires a test that edits system text and verifies the next provider request contains the edit. Also test that removed system text stays removed across later turns and resume, and that tool declarations remain correct. Preserve normal Pi behavior outside the trial.

### Implementation

Add a `system` string beside `items` in the editable file. Keep the leading system message and executable tool declarations outside `items`. Allow an empty system string. Existing files without `system` keep the saved system text.

Store version 2 state under the existing `freehand-transcript-v1` record name. Save system text and its accepted copy with the message lists. Restore both after provider input rejection. Load version 1 state without losing prior message edits or pending recovery. Version 1 did not save editable system text, so use the current default text.

Pi applies a forced extension prompt after `context_with_system`. The launcher converts that prompt into editable support text before Pi builds the request. The launcher uses a final inline extension for this conversion. The standalone package remains unchanged.

A fork gets new file paths in unchanged default system text. Edited system text stays unchanged.

Copy each supporting section once per branch state. Do not replace or restore a section when its source changes. This prevents removed instructions from returning. New section names still enter editable context once. Include tool help text, but keep executable tool declarations outside editable data.

### Affected files

- `extensions/pi-freehand-context/trial.ts`: file format, state, request messages, and recovery.
- `extensions/pi-freehand-context/trial.test.ts`: focused checks and synthetic SDK requests.
- `extensions/pi-freehand-context/cli.mjs` and `cli.test.ts`: forced prompt handling and the launcher request path.
- `docs/pi-freehand-context.md` and `docs/README.md`: implemented behavior and validation.
- This plan: accepted decisions, results, and remaining limits.

### Risks and assumptions

Removing instructions can reduce task quality. The editor must not change tool permissions or executable schemas. Provider rejection must restore system text and messages together. Manual compaction remains an explicit reset to native history.

Assume the existing tool list and launcher remain unchanged. Do not change personal settings or installed Pi code. Do not send live model requests.

### Checks and execution

- [x] Implement editable system text and version 1 state loading.
- [x] Check empty, invalid, edited, and removed system text. Check source changes, tool declarations, recovery, reload, branches, resume, and fork.
- [x] Run all three adjacent tests and repository hygiene checks.
- [x] Update the guide and record verified results.

The three adjacent tests pass with Pi's installed jiti loader. The synthetic SDK tests block network access. They check the provider request, forced extension prompt, tool changes, rejection recovery, and saved sessions. The launcher test uses a synthetic provider. An isolated launcher RPC check confirms that automatic compaction is disabled.

Shell syntax, Node syntax, `git diff --check`, and `pre-commit run --all-files` pass. No live model request was sent. Pi 1.8.0 was used. Other versions were not checked.
