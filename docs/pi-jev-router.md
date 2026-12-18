# Pi Jev router

`extensions/pi-jev-router/pi-jev-router.ts` registers the `jev/auto` virtual model. Jev always uses `openai-codex/gpt-6.3-astra`. It selects the thinking level for each step instead of using Pi's selected thinking level.

| Jev result | Thinking level | When to use it |
| --- | --- | --- |
| `routine` | `medium` | Everyday work, including simple tasks, diagnosis, planning, and ordinary corrections |
| `very_complex` | `high` | Complex reasoning, repeated mistakes, or serious quality problems |

## Routing behavior

The router sends the latest user prompt and recent activity to TypeSafe. It sends up to 16,000 characters from the latest prompt.

For context, the router sends up to 12 recent user, assistant, and tool-result messages. It sends the last 1,000 text characters from each message, with a total limit of 12,000 characters. It excludes system messages, thinking, images, tool arguments, and tool details. It does not redact other text.

The router reassesses the work before every continuation. A continuation is a model request after a tool result. A tool error reaches the next check, but does not force an upgrade. Checks happen before a model request, not during a running tool. New user requests also trigger classification.

Jev prefers medium when the cause, requirements, or approach are unclear. Minor corrections and isolated test failures also fit medium.

Jev favors high for difficult reasoning, such as concurrency, distributed consistency, or major architecture trade-offs. It also favors high when:

- Review feedback identifies serious defects, missed requirements, or several missing edge cases.
- Fixes repeat mistakes or introduce new defects.
- Unnecessary complexity requires a simpler design.
- The user identifies a reasoning mistake that requires a new approach.

The substance of review feedback matters, not harsh wording alone. These problems do not require several failed approaches. Persistent failure can justify high when stronger reasoning is needed. Productive long work, external waiting, or missing credentials alone do not justify high.

Jev assesses the remaining work. A continuation can move from medium to high, or return to medium when the problem is resolved. Each new user request starts a fresh assessment.

## Fallback and retries

The classifier has a five-second timeout and no provider retries. If Jev is unavailable, fails, or returns an unusable result, a new request uses medium and a continuation keeps its previous level.

API retries reuse the failed request's thinking level. Direct calls, such as compaction summaries, reuse the previous level. Neither calls the classifier. If there is no valid Astra 6.3 level to reuse, the router uses medium.

If Astra 6.3 is unavailable or lacks authentication, routing stops with an error. The router preserves caller cancellation.

## Usage tracking

After a classifier call, the router records returned usage in the Pi session. The record has the `classifier` kind and returned provider and model values.

The router writes this record before it checks cancellation or selects a route. If the provider returns no usage, the router records no token counts.

The router uses a narrow type assertion to call `ctx.sessionManager.appendUsage()`, which the extension context's session manager type does not expose. This compatibility boundary can break after a Pi update.

If Pi does not expose `appendUsage()` at runtime, the router shows a warning and continues routing. If Pi cannot persist usage, the error stops routing.

Jev models have a zero price in the installed catalog. Token reports are not exact Jev billing records.

## Limits and privacy

Jev can select an incorrect complexity level. The limits on recent activity can omit earlier task context. Each classification adds provider delay.

The router sends bounded user, assistant, and tool-result text to TypeSafe. This text can contain private data from tool output. If TypeSafe must not receive this text, do not use this router.

## Install

From this repository root, install the local package:

```bash
pi install "$PWD/extensions/pi-jev-router"
```

In `$HOME/.pi/agent/settings.json`, load the package path. To use Jev by default, set the provider and model:

```json
"packages": [
  "~/informatique/ai/skills_and_commands/extensions/pi-jev-router"
],
"defaultProvider": "jev",
"defaultModel": "auto"
```

After you install or update the extension, reload each open Pi session:

```text
/reload
```

New Pi sessions use the configured default. Existing sessions keep their selected model after `/reload`.

If an existing session does not select `jev/auto`, select it explicitly:

```text
/model jev/auto
```

## Validate

Run the adjacent test with the host `jiti` setup in [Local Pi resources](local-resources.md):

```bash
node "$host/node_modules/jiti/lib/jiti-cli.mjs" extensions/pi-jev-router/pi-jev-router.test.ts
```

Run the repository checks:

```bash
git diff --check
pre-commit run --all-files
```
