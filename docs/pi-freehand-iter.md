# Pi Freehand iteration

`extensions/pi-freehand-iter` is a copy of the `pi-freehand-context` trial launcher. It contains changes that make Pi work more like native freehand. Native freehand is a separate coding agent. It sends the model one `bash` tool and lets the model edit its own transcript.

The launcher is `extensions/pi-freehand-iter/pi-freehand-iter`. It reads the same configuration file as `pi-freehand`. See [Pi Freehand context](pi-freehand-context.md) for the editable transcript, the configuration, and the setup steps. The standalone package `pi-freehand-context.ts`, `cli.mjs`, and the launcher script are unchanged copies.

## Changes in `trial.ts`

- **System prompt.** The text follows the native freehand wording. It is shorter. It tells the model that context management is its own job.
- **Default `bash` timeout.** A `bash` call without a `timeout` gets 120 seconds. The system prompt tells the model to run longer jobs with `nohup`. A long call can let the prompt cache expire. The prompt cache is the provider's store of the request start, which costs less to read again.
- **Environment section.** A support message gives the date, the operating system, and the shell. The model does not need a tool call to get the date.
- **Compact skills list.** The skills section has one line for each skill: the name, the first sentence of the description, and the path. This is about one third of the size of Pi's XML list.
- **Real meter.** The meter line uses the real token count of the last request, plus an estimate for new tool results. After a context edit, the meter shows an estimate until the next request. Characters divided by four count about 25% too few tokens.
- **Context warning.** When the context first passes 70% of the window, the meter adds a warning. Above 85%, the warning shows on every turn. The warning asks for rare, deep edits that bring the context under 40% of the window.
- **Cache point after the support messages.** The extension adds a cache point to the last support message, if the request has fewer than four cache points. A cache point marks where the provider can reuse the cached request start. After a context edit, the next request reads the support messages from the cache.
- **No meter after the final answer.** The meter is not added when a turn has no tool results. Print mode (`-p`) then shows the final answer.
- **Parallel commands.** The system prompt asks the model to call independent commands in the same turn.

## Measured results

The changes were tested with `pi-autoresearch` on one real investigation task. The task needed log queries, a code change, and a local commit. Each `pi-freehand-iter` value is the mean of three runs. Both agents used the same model, `claude-opus-5-5`, at thinking level `high`. A proxy limited both agents to a 64,000-token context window. This simulates a long task in a short window.

| Agent | Cost | Turns | Wall time | Context edits | Runs that passed |
| --- | --- | --- | --- | --- | --- |
| Native freehand, 6 single runs (range) | $1.50–$2.12 | 26–38 | 587–1509 s | 0–1 | 4 of 6 |
| `pi-freehand-iter`, unchanged copy | $0.62 | 19 | 254 s | 0 | 0 of 3 |
| `pi-freehand-iter`, final | $1.00 | 34.3 | 423 s | 1.3 | 3 of 3 |

Two native freehand runs failed because the request became larger than the window. The unchanged copy failed every run. Pi limits the output size to the free space in the window. Near 60,000 tokens, the model had no space for a reply. The meter estimate was too low, so the model did not edit its context.

These changes did not help and are not included:

- A list of the largest transcript items in the warning. The model made more, shallower edits.
- A first warning at 60% or 75% of the window. At 60%, the model made more edits and the cost increased. At 75%, one run failed a quality check.
- A system prompt line that asks for small command output. One run missed a required change.

Each context edit makes the next request write the edited part to the cache again. A small number of deep edits costs less than many small edits.

## Validation

Run the tests with Pi's installed jiti loader:

```bash
host="${PI_HOST_DIR:-$(npm root -g)/@earendil-works/pi-coding-agent}"
export JITI_ALIAS="{\"@earendil-works/pi-coding-agent\":\"$host/dist/index.js\",\"@earendil-works/pi-ai\":\"$host/node_modules/@earendil-works/pi-ai/dist/index.js\",\"@earendil-works/pi-tui\":\"$host/node_modules/@earendil-works/pi-tui/dist/index.js\"}"
for test in pi-freehand-context trial cli; do
  node "$host/node_modules/jiti/lib/jiti-cli.mjs" "extensions/pi-freehand-iter/$test.test.ts"
done
```
