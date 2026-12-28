# Custom Pi sidebar

`extensions/pi-sidebar/` provides a fixed right sidebar that replaces Pi's footer. Pi's transcript and editor reflow into the remaining width, so sidebar content does not cover them. Fullscreen rendering is experimental. The extension wraps private TUI rendering and terminal-width fields, so it may break mouse selection, overlays, or future Pi upgrades. There is no proof that it fixes earlier display problems.

## Enable for all sessions

From this repository's root, install the sidebar and remove the separate compaction-count package:

```bash
pi install "$PWD/extensions/pi-sidebar"
pi remove "$PWD/extensions/pi-compaction-count"
```

These commands update the global package list in `~/.pi/agent/settings.json`. New Pi sessions load the sidebar without `-e`. Run `/reload` in each existing session.

The sidebar counts accepted Freehand context edits on the active branch. Removing `pi-compaction-count` prevents a duplicate extension indicator in Conversation. It does not disable automatic compaction.

To disable the sidebar globally, run this command from the repository root, then reload existing sessions:

```bash
pi remove "$PWD/extensions/pi-sidebar"
```

`/sidebar off` only hides the sidebar for the current process. The extension still owns the footer and suppresses the `rpiv-todo` widget. Do not load it together with `pi-sidebar-tui`, `@esso0428/pi-sidebar`, another custom footer, or another extension that reserves terminal columns.

## Displayed data

- conversation name, with the first user message as fallback;
- model, thinking level, cwd, context use, accepted context edits on the active branch, turns, cost, and cumulative input/output and cache tokens;
- one quota bar, with weekly Codex headroom or the tightest remaining percentage from quota statuses;
- main-agent runtime and cost, plus foreground children and detached async children from the active session;
- `rpiv-todo` tasks from the active session branch;
- plain-text status values from other extensions, including Ponytail; these appear below the quota row in Conversation;
- open PR/MR counts for configured repositories when `REPOS` is set;
- otherwise, Git changes in the current checkout, dirty worktrees, and discovered independent repositories.

The native footer and `rpiv-todo`'s above-editor widget are hidden because their data is shown in the sidebar.

## Dashboard layout

The sidebar uses Pi's active theme, with side padding and compact section dividers.

- The Conversation section uses compact rows without a surrounding frame.
- Long titles wrap onto two lines before truncation. Long model and quota lines wrap within the available width.
- The model row uses the footer format: `(jev) auto • high → gpt-6-astra • high`.
- 📝 ctx edits, 🔄 turns, and 💰 cost appear directly below the working directory with aligned values. Two rows follow: `tokens` (`in` and `out`) and `cache` (`read` and `write`).
- The `ctx` and `quota` bars each have a blank line above them. Extension status values follow the quota details.

The context-edit count includes accepted Freehand replacements, not individual disk writes. Invalid, no-op, and provider-rejected edits do not count. The sidebar counts markers on the active branch. Reload, resume, fork, and tree navigation follow session history. Manual compaction retains earlier branch markers. An edit made before this feature does not count retroactively. Compaction usage still contributes to conversation cost.

Token totals sum recorded assistant, tool, standalone usage, compaction and branch-summary usage on the active branch. They update when a response completes and replay after reload, resume, compaction and tree navigation. They measure cumulative processing, not the current context size: sending the same context again counts again. Input is uncached input; cache reads and writes are separate categories, not included in the displayed input count. Values use compact `k`/`M` formatting. Missing token fields contribute zero; invalid or negative counts are ignored.

Child tokens count only when Pi attributes them to usage records on this branch. Detached child cost snapshots do not supply token totals, so token coverage can differ from conversation cost. No tokens are estimated from dollar amounts. Run `/reload` in existing sessions to load the updated local sidebar.

The bars use 14 cells when space permits. Partial blocks show small percentages instead of rounding them to an empty bar. Context shows the percentage used and token counts. Quota shows the percentage remaining.

A white vertical tick inside the quota bar marks even pace: the percentage that should remain if use is spread evenly until reset. For example, with 1.5 days left in a seven-day period, it sits near 21%. Fill beyond the tick means slower use; fill short of it means faster use. The tick replaces one cell, so the bar keeps its width. Its position moves on redraws without waiting for a quota fetch. Movement is limited to whole cells: on a 14-cell weekly bar, adjacent positions are about 13 hours apart. The quota percentage can change many times before the tick visibly moves.

For direct Codex, the tick uses the weekly account window's actual duration and reset. When `pi-quotas-usage-status` supplies a matching weekly snapshot, both the bar fill and tick use that refresh unless the separate account request is newer. Actual fetch timestamps choose between these sources; reading cached footer data does not make it newer. Codex windows without explicit numeric usage and duration cannot supply timing or replace valid direct account data. The separate account request also remains a fallback when no weekly snapshot exists. Otherwise, `pi-quotas-usage-status` supplies timing for the lowest displayed remaining percentage; rounded ties use the first window. The sidebar reads a synchronous, session-scoped `pi-quotas-usage:meter` snapshot and checks that it matches the current footer text. The quota extension publishes timing before requesting a status redraw, so the first paint receives the updated percentage and timing together. Unknown, invalid, or expired timing hides the tick. Synthetic weekly credits have no tick because their timestamp describes a partial daily refill, not a full quota reset. Other text-only quota sources keep their existing bars without a tick. Reload both updated extensions with `/reload`.

For virtual models, the arrow shows the physical model and thinking level of the latest successful response. Failed and aborted responses do not replace that route. Without a successful response, the model line shows only the selection. Physical model selections do not show an arrow.

Existing `pi-quotas-usage` text appears beside the quota bar. Token-status text appears beneath it. These indicators retain their colors and refresh behavior. The quota line omits the healthy `cap:OK` marker, including colored versions. It retains `cap:REACHED` warnings.

For direct Codex selections, an available weekly account value controls the quota bar. Otherwise, the bar uses the lowest remaining percentage in `pi-quotas-usage`. Multiple windows still share one bar. Status formats without percentages keep their text but show an unknown bar value. An em dash indicates missing data, not zero remaining quota.

Extension status values appear in the dim theme color below the quota details. They share a row with ` · ` separators and wrap within the sidebar width. The sidebar sorts values by key but does not show internal-key labels. It removes embedded styles before applying the dim color. Short MCP and Ponytail statuses share one row. Native `mcp` and `mcp-auth` statuses remain excluded, and quota statuses keep their existing presentation.

The optional [Sundae deploy lock indicator](pi-sundae-deploy-status.md) uses a separate warning row below these statuses.

Agents and tasks appear below Conversation. Main agent always appears first in Agents, including before any child agent runs.

With `REPOS` set, the Git section shows repository names, count badges, and draft/CI breakdowns. Otherwise, it shows repository names, branches, changed-file counts, and file details. Short terminals limit section content and can omit sections entirely.

## Agents

The **Agents** section follows Conversation. Each agent has a name line and a second line with status, cumulative runtime, and cost. Main agent always appears first, even when no child agent has run. A green dot and `Running` show an active agent loop. A red dot and `Stopped` show an inactive loop.

Main agent runtime sums intervals from `agent_start` to `agent_end`. It includes tool execution and waits for foreground children, but excludes idle time between loops. Completed intervals persist in sidebar entries and replay on the active branch after reload, resume, tree navigation, and compaction. Runtime before this update is unavailable, including in older sessions. An abrupt process kill can lose the open interval.

Main agent cost sums assistant response usage on the active branch. It excludes child, tool, and summary usage. It updates when a response completes, before Pi saves the response to the transcript.

Conversation cost uses assistant usage on the active branch. It adds each child run's own cost once, plus summary usage and unrelated tool usage. It removes identifiable child usage from subagent tool totals before it adds child costs. Async tool results and status snapshots use canonical run keys, so both sources do not add the same run twice. Nested tool usage offsets persist in the session. For older foreground snapshots, the sidebar uses reported costs when it can identify them.

Nested agent rows show each agent's own cost. They do not repeat the inclusive cost of the parent and its descendants. Historical reports can lack enough data to recover all costs. Reported costs are not invoices. Conversation shows three decimal places. Agent rows show four. Hidden rows and summaries mean visible agent rows alone can differ from Conversation cost.

Child metrics include foreground calls, detached runs, and nested descendants that pi-subagents reports. Entries remain after a child stops and survive reload, compaction, and `/tree` navigation within that branch. A green dot and `Running` mean at least one invocation is running. A red dot and `Stopped` mean none are running.

Child runtime and cost combine the agent's invocations (`1m46s · $0.4660`). Parallel child durations are summed. Pending top-level children are not listed, and totals do not carry across Pi sessions. The section refreshes every second.

Async metrics use pi-subagents' validated run status. The sidebar accepts lifecycle versions 2 and 3, plus the unversioned workflow status from pi-subagents 0.45. Running state also uses event-bus RPC `data.fleet` version 1 as an ephemeral zero-metric fallback. A `subagent` call that omits `async` runs in the background with pi-subagents 0.41. Missing or invalid status data leaves recorded rows and totals intact. Use `/subagents-fleet` for detailed run inspection and controls.

## Tasks

Each task appears on one line with its status, subject, and active label when present. The section shows the completed task count. Deleted tasks are hidden. Tasks do not show per-task time or cost.

## Weekly Codex quota

For direct Codex selections, the quota bar shows the weekly account percentage remaining, not usage attributed to the current conversation. The detailed `pi-quotas-usage` status appears once beside the bar, for example `7d: 100% left (in 6d20h53m)`. There is no duplicate `Codex 7d` label or separate reset line. Without a quota status, the account value supplies a compact `7d: 83% left (in 6d)` fallback; the reset is omitted when unknown. Session metrics appear before both bars.

The extension resolves the current Codex OAuth token through Pi and queries OpenAI's account-usage endpoint. The fallback request refreshes at session start, after completed agent runs, on Codex model selection, and on `/sidebar refresh`. When the quota extension supplies newer weekly account data, the bar and tick also receive its 60-second and turn-based refreshes. An older cached footer value cannot override a newer manual account refresh. Tokens and responses remain in memory and are never logged or persisted. Pending requests show `Loading account quota…`. Authentication, request, or response failures show `Account quota unavailable`.

## Commands

```text
/sidebar                 Toggle the sidebar
/sidebar on              Show it
/sidebar off             Hide it
/sidebar width 50        Set width for this process (20–80)
/sidebar refresh         Refresh quotas and the active Git mode
/sidebar status          Show current state, width, and repository count
```

The default width is 53 columns. With the 70-column minimum for Pi and a one-column separator, the terminal needs at least 124 columns to show the default-width sidebar. It automatically hides when showing it would leave fewer than 70 columns for Pi.

## Open PR/MR counts

When the `REPOS` environment variable exists, the Git section replaces local changes with open request counts. Use the same comma-separated repository URLs as `pi-open`:

```bash
REPOS=https://github.com/acme/widgets,https://gitlab.example.com/acme/group/gadgets \
  pi --tui-mode fullscreen -e /path/to/extensions/pi-sidebar
```

Each repository shows its total in parentheses directly after its name, like `acme/widgets (1)`. The count uses a bold, muted badge without right alignment. The next row splits that total into drafts and two CI groups. Hostnames do not appear.

```text
acme/widgets (4)
1 draft · 2 CI ✓ · 1 CI !
```

- `draft` counts all draft requests, regardless of CI.
- `CI ✓` counts non-draft requests with a successful combined CI status.
- `CI !` counts other non-draft requests, including failed, pending, running, canceled, skipped, or missing CI.

Groups with zero requests stay hidden. Separators appear only between visible groups. The visible counts add up to the repository total. GitHub uses the latest commit's status rollup. GitLab uses the head pipeline status. These groups describe CI, not review approval or mergeability.

Repositories with zero requests stay hidden but remain in the refresh list. If every repository has zero requests, the section shows `No open PRs or MRs`. Loading rows and errors stay visible.

Each refresh reads pages of up to 100 requests. It does not stop at `/open`'s 100-request listing limit. If any page fails, the repository shows `unavailable` instead of partial counts.

GitHub hosts use authenticated `gh`. GitLab hosts use authenticated `glab`. Host detection follows `pi-open`: names must start with `github` or `gitlab`. The sidebar imports its shared repository helper from `extensions/pi-open/repos.ts`. Keep that directory beside `pi-sidebar` when copying these source packages. Loading the `pi-open` extension itself is not required.

Counts refresh at startup and about every five minutes. `/sidebar refresh` bypasses that interval. Each repository refresh has a 15-second budget across all read-only queries. Loading and failed requests never appear as zero. Failed requests show `unavailable` with an error instead of retaining an outdated count.

An empty `REPOS` value shows `No repositories in REPOS`. Invalid entries show configuration errors. Neither case falls back to local Git changes. Relaunch Pi with `REPOS` unset to restore local Git mode. Changes to the environment inside Pi take effect after `/reload`.

## Git discovery

This mode applies only when `REPOS` is unset. No forge API requests run in this mode.

Git's native worktree list is refreshed for the checkout containing Pi's cwd and for every discovered independent repository below it. This includes sibling and nested-repository worktrees outside the current directory tree. Dirty worktrees are always shown. The checkout containing Pi's cwd remains visible when clean; other clean worktrees are hidden unless their Git status changed while the current Pi conversation was open, after which they remain visible as clean for that conversation. This memory is stored in the Pi session, survives `/reload`, and follows the active `/tree` branch. A clean worktree that was merely present at startup or opened by another process remains hidden.

Below the current checkout, directories containing their own `.git` directory become independent repository groups. Their primary checkouts and linked worktrees follow the same dirty and conversation-memory rules. Linked-worktree container rows are filtered from the status of the repository that owns them instead of appearing as untracked directories.

Files are grouped under their checkout or repository, and long paths are shortened from the left so the filename remains readable. If the current checkout is clean and no other worktree or nested repository qualifies, the Git section shows its header and one compact `clean` row. When the terminal is too short, the sidebar reports how many rows remain undisplayed.

Git worktree membership and Git state refresh every 15 seconds and after relevant Pi events. `/sidebar refresh` also forces independent-repository rediscovery.

## Fullscreen trial checks

The restored package passed its adjacent tests on Pi 1.4.0. Terminal checks covered scrolling, width changes, on/off, narrow-window hiding, reload, and the `/git` overlay. Fullscreen checks also loaded the user's existing extensions.

One scrolling capture showed a briefly blank sidebar before repainting. Pi's fullscreen renderer erases whole rows, including sidebar cells. The compositor now adds the sidebar paint to the same synchronized output frame as Pi's render. Terminals that support synchronized output, such as iTerm2, then show both together. This fix has unit-test coverage only. No terminal capture confirms it yet. Mouse selection, inline images, and a real external editor were not tested.

The dashboard redesign also passed layout checks at widths 20, 40, 53, and 80, including Unicode text and unknown context usage. Real Pi checks covered reload, width changes, narrow-window hiding, and restoration. Populated and empty fixtures were inspected in xterm with dark and light themes.

Session-card checks covered virtual-model replay, the selected and routed thinking levels, quota placement, reload, and narrow-window hiding. They used synthetic responses and quota statuses without model requests. Dark and light screenshots are under `/tmp/pi-sidebar-session-card-proof/`.

The compact two-bar layout passed adjacent tests and real Pi reload, width, hiding, and restoration checks. Dark and light screenshots were inspected. Synthetic fixtures and terminal captures are under `/tmp/pi-sidebar-simple-bars-proof/`. No live model request was needed.

The token rows passed the adjacent sidebar suite, including usage aggregation, response timing, reload, compaction, tree navigation and width checks. Synthetic xterm renders were inspected at widths 20, 40 and 53; captures are under `/tmp/pi-sidebar-tokens-proof/`. No live Pi reload or provider request was performed.

The even-pace tick passed both adjacent quota and sidebar test suites. Synthetic xterm fixtures were visually inspected for slower use, faster use, period start, and expired timing. The captures are under `/tmp/pi-quota-pace-proof/`. This check did not reload a live Pi session or make model or provider requests.

Quota-refresh regression tests also cover timing availability inside `setStatus`, the first sidebar frame after a refresh, repeated quota text with changed timing, weekly-window order, provider isolation, cache timestamps, newer manual account results and fallback. These checks use in-memory data and a controlled clock; no live reload or provider request was performed.

Original trial captures are under `/tmp/pi-sidebar-proof/`. Dashboard captures and screenshots are under `/tmp/pi-sidebar-dashboard-proof/`. These files are temporary. The compact layout retains the same fullscreen risks.

## Compatibility and troubleshooting

Pi currently has no public API for either a non-overlapping persistent side column or Codex account quota. This extension wraps private `tui.doRender` and `terminal.columns` fields and reads the undocumented Codex `/backend-api/wham/usage` endpoint, then restores the TUI fields on reload or shutdown. A future Pi or OpenAI change can break either contract; quota failures degrade to `unavailable`.

If the sidebar disappears after an upgrade:

1. run `/reload` and read the warning notification;
2. verify no other sidebar or custom-footer extension is loaded;
3. run the adjacent test:

   ```bash
   host="$(npm root -g)/@earendil-works/pi-coding-agent"
   export JITI_ALIAS="{\"@earendil-works/pi-coding-agent\":\"$host/dist/index.js\",\"@earendil-works/pi-tui\":\"$host/node_modules/@earendil-works/pi-tui/dist/index.js\"}"
   node "$host/node_modules/jiti/lib/jiti-cli.mjs" extensions/pi-sidebar/pi-sidebar.test.ts
   ```

4. launch the fullscreen trial from the repository root with `pi --tui-mode fullscreen -e "$PWD/extensions/pi-sidebar"`.

The compositor skips painting while Pi's TUI is stopped for an external editor and restores the terminal cursor during disposal. Fullscreen mode may avoid scrollback issues, but raw painting outside Pi's screen model and private TUI hooks remain unsupported.
