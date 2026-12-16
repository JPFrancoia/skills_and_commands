# Pi Persistent

Use Persistent for a task that needs several attempts, independent checks or monitoring. It is off by default. It requires Pi's direct `openai-codex/gpt-6.3-astra` model. It does not switch providers or use an API key from another account.

## Try it without installing

From the repository root:

```bash
pi -e "$PWD/extensions/pi-persistent" --model openai-codex/gpt-6.3-astra
```

In Pi, enter the command and the task as separate messages. For example:

```text
/persistent 30m
Fix the failing tests. Reproduce each failure, check the cause, fix it and run the suite again. Don't change the public API or push anything.
```

For regular use, [load the local package](local-resources.md#install-an-extension) from `extensions/pi-persistent`. Run `/reload` in open sessions, then `/persistent status` to check the mode. Do not load another extension that owns `/persistent` or changes Astra's reasoning effort at the same time.

## Controls

| Command | Result |
| --- | --- |
| `/persistent` | Toggle between off and rolling mode. |
| `/persistent on` | Give each new task a rolling 24-hour budget. |
| `/persistent 30m` | Use a fixed limit per task. Use positive whole seconds, minutes or hours, such as `90s` or `2h`. |
| `/persistent status` | Show the mode, active UTC deadline and next check during sleep. |
| `/persistent off` | Restore ordinary Pi reasoning and remove the clock and sleep tools. |

**A fixed limit is a maximum, not a target.** With `/persistent 8h`, if the agent finishes and verifies the task in 45 minutes, its final answer ends the run. The extension makes no more requests to fill the remaining time. Persistent stays on, and the next task gets a fresh eight hours.

**Rolling mode has no hard stop.** At the first request 12 hours or more after the last budget started, the model receives a new 24-hour window from that point. It can work for more than a day. Neither mode limits tokens or spending. State a stopping condition. Use a fixed duration when you need Pi to cancel unfinished work.

While Pi is working, use steering to give feedback or ask a question. It wakes a sleeping agent without resetting the timer. A queued follow-up runs after a final answer and starts a new budget. Time spent in tools and waits counts.

Press **Esc** to cancel before changing modes. A fixed deadline requests cancellation and blocks new tools. Cancellation can interrupt the answer; it does not undo changes or terminate detached jobs. A cancelled run switches Persistent off. So do a model switch away from Astra, a session or tree change, reload and exit. Keep Pi running.

## How it works

The extension adapts [Codex 0.177.4's Astra instructions and budget](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/models-manager/models.json). It asks Astra to try alternatives, improve and verify its first result, continue independent work around blockers, and report progress without ending the task. Existing approval rules still apply. It cannot dismiss a blocking Pi dialog or authorize an action.

`persistent_clock` returns UTC time and the deadline. `persistent_sleep` waits up to 12 hours per call and shows what the agent intends to check next. Waiting itself makes no model requests. Checking again uses quota. Pi does not run a background scheduler or automatically restart the agent after a final answer. The model decides when the task is done.

For this subscription route, [Codex sends `disabled` instead of a fixed reasoning effort](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/protocol/src/openai_models/reasoning_effort.rs). The extension applies that mapping to outgoing requests and removes conflicting effort updates. Pi can still display your usual thinking level, such as High. Persistent overrides it for these requests only. `/persistent off` restores the selected level without changing your settings. The instructions and time reminders stay outside Freehand's editable transcript. During a tool loop earlier reminders stay at their original positions so new requests can reuse the same prefix. Rewriting the context can invalidate that prefix.

## Offline verification

Run from the repository root. The test uses Pi's Codex request builder and synthetic replies. It checks the request format and local behavior, not the account's model access or live model performance.

```bash
host="$(npm root -g)/@earendil-works/pi-coding-agent"
ai="$host/node_modules/@earendil-works/pi-ai/dist"
export JITI_ALIAS="{\"@earendil-works/pi-coding-agent\":\"$host/dist/index.js\",\"@earendil-works/pi-ai/api/openai-codex-responses\":\"$ai/api/openai-codex-responses.js\",\"@earendil-works/pi-ai\":\"$ai/index.js\",\"typebox\":\"$host/node_modules/typebox/build/index.mjs\"}"
node "$host/node_modules/jiti/lib/jiti-cli.mjs" extensions/pi-persistent/pi-persistent.test.ts
```
