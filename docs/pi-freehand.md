# Pi Freehand

`extensions/pi-freehand` makes Pi work like native freehand. Native freehand is a separate coding agent. It gives the model a short system prompt, few tools, and a context file that the model can edit.

Load the extension like any other Pi package. It needs no launcher. See [Pi Freehand setup](pi-freehand-iter-setup.md) for the full setup.

## What the extension does

- **System prompt.** The extension replaces Pi's default system prompt with the text in `extensions/pi-freehand/SYSTEM.md`. That file has three placeholders: `{context_file}`, `{session_file}`, and `{bash_timeout}`. The extension fills them in for each session.
- **Editable context.** The extension writes the full model context to `<temp dir>/pi-freehand/<session id>.json` after each turn. The file contains `{"system":"...","items":[...]}`. When the model edits the file, the next request uses the edited version. The original session history stays unchanged.
- **Accepted edit markers.** After a non-error, non-aborted assistant response, the extension adds a `pi-freehand-context-edit` session entry when a context edit is pending. It first saves the cleared pending state. One accepted replacement adds one marker, regardless of how many times the extension writes the file. Invalid, no-op, and provider-rejected edits do not add markers. A timeout or abort leaves the edit pending. A later successful response accepts the pending edit. A length response accepts it, as in existing Freehand behavior. These markers do not enter the model context or prompt.
- **Support messages.** Project instructions, the skills list, extension prompt text, and an environment section (date, operating system, shell) go into editable user messages at the start of the context. Pi adds each section once.
- **Compact skills list.** The skills section has one line for each skill: the name, the first sentence of the description, and the path.
- **Meter.** After each turn with tool calls, the extension adds one hidden line with the turn number, the real context size, tokens, cost, and elapsed time.
- **Context warning.** When the context first passes 70% of the window, the meter adds a warning. Above 85%, the warning shows on every turn. The warning asks for rare, deep edits that bring the context under 40% of the window.
- **Default `bash` timeout.** A `bash` call without a `timeout` gets 120 seconds.
- **Cache point after the support messages.** The extension adds a cache point to the last support message when the request has fewer than four. A cache point marks where the provider can reuse the cached start of a request. After a context edit, the support messages stay cached.
- **No automatic compaction.** The extension cancels threshold and overflow compaction. Compaction is Pi's process that replaces old messages with a summary. Manual `/compact` still works and resets the editable context to Pi's summary.

## Edit rules

The extension checks each edit before it uses it:

- Roles must be `user`, `assistant`, or `toolResult`.
- Each tool call must have its result directly after it.
- Images must be inline base64 data.

If an edit is not valid, the extension keeps the previous context and shows a warning. If the provider rejects the input after an edit, the extension restores the last accepted context for the next request. It does not retry the request.

The extension saves its state in `freehand-transcript-v1` custom session records. Resume, reload, fork, and branch selection restore the edited context. Accepted edit markers follow session history and the active branch. Manual compaction retains earlier markers. Edits made before marker support do not count retroactively.

## Change the system prompt

Edit `extensions/pi-freehand/SYSTEM.md`. New sessions use the new text after `/reload` or a restart. Do not create `~/.pi/agent/SYSTEM.md`. The extension replaces Pi's default prompt by itself.

If another extension forces a system prompt, the extension moves that text into an editable support message.

## Measured results

The changes were tested with `pi-autoresearch` on one real investigation task. The task needed log queries, a code change, and a local commit. Each Pi value is the mean of three runs. Both agents used the same model at the same thinking level. A proxy limited both agents to a 64,000-token context window. This simulates a long task in a short window.

| Agent | Cost | Turns | Wall time | Context edits | Runs that passed |
| --- | --- | --- | --- | --- | --- |
| Native freehand, 6 single runs (range) | $1.50–$2.12 | 26–38 | 587–1509 s | 0–1 | 4 of 6 |
| Pi with the old trial editor | $0.62 | 19 | 254 s | 0 | 0 of 3 |
| Pi with these changes | $1.00 | 34.3 | 423 s | 1.3 | 3 of 3 |

Two native freehand runs failed because the request became larger than the window. The old trial editor failed every run. Pi limits the output size to the free space in the window. Near 60,000 tokens, the model had no space for a reply. The old meter estimate was too low, so the model did not edit its context.

With the full context window, native freehand had a mean of $1.12, 31.8 turns, and 647 s over 4 runs. Pi had $0.95, 22.5 turns, and 344 s over 2 runs.

These changes did not help and are not included:

- A list of the largest context items in the warning. The model made more, smaller edits.
- A first warning at 60% or 75% of the window. At 60%, the cost increased. At 75%, one run failed a quality check.
- A system prompt line that asks for small command output. One run missed a required change.

Each context edit makes the next request write the edited part to the cache again. A small number of deep edits costs less than many small edits.

## History

The extension started as the `pi-freehand` trial launcher in `extensions/pi-freehand-context`. The launcher started Pi through the SDK to turn off compaction and to select tools. Settings now do both, so the launcher and that package were removed.

## Validation

Run the test with Pi's installed jiti loader:

```bash
host="${PI_HOST_DIR:-$(npm root -g)/@earendil-works/pi-coding-agent}"
export JITI_ALIAS="{\"@earendil-works/pi-coding-agent\":\"$host/dist/index.js\",\"@earendil-works/pi-ai\":\"$host/node_modules/@earendil-works/pi-ai/dist/index.js\",\"@earendil-works/pi-tui\":\"$host/node_modules/@earendil-works/pi-tui/dist/index.js\"}"
node "$host/node_modules/jiti/lib/jiti-cli.mjs" extensions/pi-freehand/pi-freehand.test.ts
```
