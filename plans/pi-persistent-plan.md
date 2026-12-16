# Pi Persistent

## Brief
Give Pi users the autonomy and time budget of Codex Persistent on GPT-6.3 Astra. Let the model improve and verify the result, handle steering, and wait for external events in one active task. Keep ordinary Freehand sessions unchanged.

## Current state / relevant context
Pi 1.10.0 supports provider request hooks and interruptible tools. Freehand builds its own transcript. The Codex `rust-v0.177.4` model catalog defines Astra's persistent instructions, a 24-hour budget and a 12-hour refresh. The Codex transport maps this selection to `disabled` effort. Pi does not offer it as a thinking level.

## Proposed implementation
Build a self-contained, opt-in `/persistent` extension for `openai-codex/gpt-6.3-astra`. Adapt the upstream model instructions and budget, not the former `/autonomous` loop. Deliver them and UTC reminders in the provider payload, replaying earlier insertions at stable boundaries. Expose a clock and interruptible sleep while enabled. Permit an explicit fixed duration instead of renewal. A final answer ends the task as in Codex; no hidden second inference after a final. This keeps the model in control but cannot guarantee that a model never stops early.

## File-by-file impact
- `extensions/pi-persistent/package.json`, `pi-persistent.ts`: local package, commands, lifecycle, tools and request adaptation.
- `extensions/pi-persistent/` prompt and attribution: pinned Codex instructions with Pi-specific tools and permission boundaries.
- `extensions/pi-persistent/pi-persistent.test.ts`: focused tests and isolated Pi/Freehand exercise.
- `docs/pi-persistent.md`, `docs/README.md`, `docs/pi-freehand-iter-setup.md`: usage, constraints, index and opt-in Freehand setup.
- `~/.pi/agent/settings.json`: separately authorized user installation. No dependency patches or global instruction changes.

## Risks and edge cases
Rolling time is not a hard cost limit. Never start extra provider calls, switch providers, infer permissions or run a daemon. Preserve existing tools, approvals and prompt prefixes. Handle interruptions, queued input, retries, context edits, expiry, model/session changes and invalid arguments. Cancellation does not kill detached processes.

## Validation / testing
Check against the pinned Codex sources. Test mode isolation, payloads, clock/renewal boundaries, fixed expiry, sleep and cancellation. Use installed Pi with Freehand and synthetic responses to check tool iteration and final settlement offline. Check documentation, `git diff --check` and repository pre-commit. Verify installation separately with offline package listing and command discovery. No paid inference.

## Step-by-step execution checklist
- [x] Inspect the repository, Pi hooks and the Codex version; establish an upstream reference.
- [x] Implement the gated package and attribution; confirm off mode leaves requests alone.
- [x] Exercise normal and interrupted runs with focused tests and the real Pi runtime offline.
- [x] Document actual usage and limitations, run hygiene checks and record results.
- [x] Install the local package after explicit approval and verify registration in the user configuration.

## Open questions / assumptions
No blocking decisions. Match the installed Codex version and direct subscription route. Default off; enable only for the current loaded session. Re-enable after cancellation, reload or switching models. The user requested installation after the initial implementation. Other providers and post-final polling are out of scope.

## Completion
Completed 2026-12-15. Pi 1.10.0 registered the package once alongside Freehand in an isolated CLI session. The adjacent jiti tests passed with the real Pi SDK, Codex request serializer and synthetic replies. They covered effort mapping, stable request prefixes, context replacement, rolling renewal, fixed cancellation, steering during sleep and no extra request after a final. Repeated wakes from a single queued follow-up are suppressed. Strict TypeScript checks, new-file whitespace and local documentation link checks, `git diff --check`, `pre-commit run --all-files` and a direct Gitleaks scan of the new extension passed. No live provider inference was performed.

After the separate installation request, the local package was added after Freehand in the existing user settings, preserving the symlink and Astra High default. `PI_OFFLINE=1 pi list` resolved the package. A fresh Pi RPC session with those settings registered `/persistent` exactly once without startup errors. The mode is off by default. The usage guide now distinguishes a fixed maximum from a minimum run time and explains the displayed thinking level.
