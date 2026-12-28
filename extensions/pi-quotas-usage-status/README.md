# pi-quotas-usage-status

This Pi extension shows the remaining quota for the active provider in the footer.

It contains only the footer feature from `@latentminds/pi-quotas`. It does not add quota commands, warnings, token totals, or settings.

## Behavior

The extension refreshes the footer every 60 seconds and after each turn.

With `pi-sidebar`, the existing quota bar has a white vertical tick for even pace. Its position is the percentage of the quota period still left: halfway to reset, the tick is at 50%. A fill beyond the tick means slower use than even pace; a fill short of it means faster use.

The tick follows the same window as the bar: the lowest displayed remaining percentage, or the sidebar's weekly account window for direct Codex selections. Rounded ties use the first window. Missing, invalid, or expired timing hides the tick. Synthetic weekly credits have no tick because their timestamp describes a partial daily refill, not a full quota reset. The bar width, colors, and footer text do not change.

The sidebar reads a session-scoped `pi-quotas-usage:meter` snapshot containing the current status and selected window's remaining percentage, reset timestamp in milliseconds, and duration in seconds. Codex snapshots also include the weekly account window, selected by duration rather than position. The extension publishes these values before the status redraw, so the quota percentage and tick receive the same refresh. Direct Codex uses the newer of this weekly snapshot and its separate account request for both bar fill and tick. Cache hits retain the original fetch timestamp, so an older footer result cannot override a newer manual account refresh. Codex windows without explicit numeric usage and duration cannot supply timing or replace valid direct account data. The sidebar accepts a snapshot only when it matches the displayed status. No credentials or raw provider responses are sent through this event.

The tick also advances with time on sidebar redraws between quota refreshes. It moves one character cell at a time: on a 14-cell weekly bar, adjacent positions are about 13 hours apart. An unchanged position does not necessarily mean a missed refresh. Legacy text-only quota sources have no timing tick.

Reload both updated extensions with `/reload` in each open Pi session.

For a virtual model, the footer follows the provider that handles the assistant request. A new virtual session shows no quota before the first provider response.

The extension clears old results after a provider change. It also rejects results from an old session or provider.

If `pi-synthetic` provides its own Synthetic footer, this extension hides its duplicate Synthetic status.

## Supported providers

- Anthropic
- OpenAI Codex
- GitHub Copilot
- OpenRouter
- Synthetic
- xAI
- Z.ai
- OpenCode Go
- Kimi Code
- Ollama Cloud

## Install

From the repository root, run:

```bash
pi install "$PWD/extensions/pi-quotas-usage-status"
```

Then reload each open Pi session:

```text
/reload
```

Remove any existing `extensions/pi-quotas` or `npm:@latentminds/pi-quotas` package entry.

## Credentials

The extension uses the credentials that Pi stores in `~/.pi/agent/auth.json`.

OpenCode Go also accepts these environment variables:

- `OPENCODE_GO_WORKSPACE_ID`
- `OPENCODE_GO_AUTH_COOKIE`

Synthetic also accepts `SYNTHETIC_API_KEY`. Ollama Cloud also accepts `OLLAMA_API_KEY`.

The extension does not log or store new credential data.

## Limits

Some providers use private or undocumented quota endpoints. A provider change can make its footer value unavailable.

A direct Anthropic API key has no subscription quota data. The extension hides the footer for that credential type.

## Source license

The provider and footer code comes from `@latentminds/pi-quotas`. The copied code remains under its MIT license.

See [LICENSE](LICENSE).
