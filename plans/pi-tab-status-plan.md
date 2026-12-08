# Plan: Pi tab status

Completed: 2026-12-08.

## Brief

Show Pi state in the terminal tab. Use colored title dots for work, completion, a question that needs a response, errors, and idle state.

## Current state / relevant context

Pi reports work and dialog events. The extension sets terminal titles in Konsole and Ghostty. A title format is the pattern that a terminal uses to display its tab title. Konsole requires the title format to contain `%w`. The current active profile uses `%w`. Pi also sends OSC 7501 in iTerm2 without this extension.

## Proposed implementation

Use colored title dots in both Konsole and Ghostty. Use 🟠 for work, 🟢 for completion, 🔵 for waiting, 🔴 for errors, and ⚪ for idle. A title dot avoids changes to custom Konsole icons. Remove the dot when the session exits. Do not change iTerm2 behavior.

A natural-language question does not open a Pi UI dialog. Use a question tool that opens a dialog to show the waiting state.

## File-by-file impact

- `extensions/pi-tab-status/`: package manifest, extension, and adjacent tests.
- `docs/pi-tab-status.md` and `docs/README.md`: behavior, installation, limits, and guide index.
- Local Pi settings: add the package without changing other settings.

## Risks and edge cases

A text question does not produce a dialog event. Cancelled work must not show completion. Terminal errors must not show success. Headless sessions must not set terminal titles. Session renames must retain status. Other title extensions can overwrite the title. A terminal multiplexer can block title sequences.

## Validation / testing

Check state changes, dialog close, cancellation, errors, renaming, shutdown, and non-interactive modes with assertions. Check the real terminal path and package installation. Check Konsole title display and Ghostty title handling when practical. Run repository hygiene checks. Success requires all five states and a working package installation.

## Step-by-step execution checklist

- [x] Inspect Pi events, package patterns, and terminal support.
- [x] Implement the extension and pass focused tests.
- [x] Check the real terminal path and install the package.
- [x] Update documentation and record verified limits.

## Open questions / assumptions

Apply the package to interactive Pi sessions in Konsole and Ghostty. Preserve session names in titles. Use the neutral dot at startup and after cancellation. Remove the dot at exit. Existing sessions need `/reload`. Do not send commands into the current conversation automatically.

## Results

- Focused tests passed for all five states, dialog close, retries, cancellation, compaction, renaming, title safety, shutdown, and non-interactive modes.
- A separate Konsole window ran the installed package with a local test provider. No model API calls were necessary.
- The real Pi run showed orange during work, blue during a confirmation dialog, and green after completion. Terminal title queries confirmed each state.
- A screenshot confirmed the visible colored dots. Evidence: `/tmp/pi-tab-status-check-eKLx0G/konsole-dot-titles.png`.
- The test Pi session and its Konsole window exited cleanly. The current conversation was not restarted or given commands.
- `pi install` added one package entry. `pi list` resolved it. Existing sessions still need `/reload`.
- `git diff --check` and `pre-commit run --all-files` passed. Unrelated changes stayed unchanged.
- Ghostty has automated title checks, but no visual runtime check. iTerm2 was not changed or checked on macOS.
