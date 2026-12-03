# Plan: Sundae lock indicator

Completed: 2026-12-03.

## Brief

Show when a local Sundae operation holds its lock. A lock lets only one operation use a shared resource at a time. Put the indicator near Ponytail in Pi.

## Current state / relevant context

The lock file remains after release. The file alone does not show whether a process holds the lock. The Pi sidebar groups extension statuses in the Conversation section.

## Proposed implementation

Read the Linux lock table and match the local lock file. Get its absolute path from the environment variable `PI_SUNDAE_DEPLOY_LOCK`. An absolute path starts at the file system root. Do not acquire the lock or read operation records. Show a warning only while a process holds the lock.

## File-by-file impact

- `extensions/pi-sundae-deploy-status/`: package, extension, and focused tests.
- `extensions/pi-sidebar/`: warning placement and layout tests.
- `docs/`: display, installation, privacy limits, and documentation index.

## Risks and edge cases

The lock can cover different operations. It does not identify the operation or prove readiness. An unavailable lock table leaves the indicator hidden. One-second polling can miss short operations. Public files must not include private operation details.

## Validation / testing

Use a temporary file and a separate process to hold its lock. Check the indicator appears and then clears, while the file remains. Check another lock does not match. Test sidebar placement, warning color, and narrow widths. Inspect an isolated Pi session. Run relevant tests and repository hygiene checks.

## Step-by-step execution checklist

- [x] Inspect local lock and Pi status behavior.
- [x] Implement the indicator and sidebar warning. Pass adjacent tests.
- [x] Inspect the indicator in an isolated Pi session with a temporary lock.
- [x] Review public files for private details. Update usage notes and record results.

## Open questions / assumptions

Each Pi session that loads the package and has the local setting can show the indicator. The indicator does not name the lock holder. This task does not change live Pi settings or the shared system.

## Results

- Both extension tests passed. A separate test process acquired and released a temporary Linux lock.
- Pi showed the badge below Ponytail in the sidebar and in the footer without the sidebar. The badge survived `/reload` and cleared after release.
- The public files show the Sundae name and the setup variable, not the lock path or release details.
- `git diff --check` and `pre-commit run --all-files` passed. No live operation ran.
