# Pi Freehand context

`extensions/pi-freehand-context/pi-freehand-context.ts` lets the model edit its own context, as the Freehand harness does. The context is the list of messages that Pi sends to the model.

## Behavior

Before each model request, the extension writes a context file:

```text
<temp dir>/pi-freehand-context/<session id>.json
```

The file has one item for each message in the model context. Each item has these fields:

- `id`: the session entry ID.
- `role`: `user`, `assistant`, `toolResult`, or `custom`.
- `tokens`: an estimate at four characters for each token.
- `text`: the text of the message.
- `calls`: the tool calls of an assistant item, with editable arguments.

The model edits the file with its normal tools. After the tool calls of a turn finish, the extension compares the file with the version that it wrote. It adds one `context_edit` entry for each changed item. A `context_edit` entry is a Pi session entry that removes or replaces one message in the model context. The raw history stays in the session file.

The extension applies these rules:

- If the model deletes an item, Pi removes that message.
- If the model changes the text or tool call arguments, Pi replaces only that content.
- If the model deletes an assistant item, Pi also removes the results of its tool calls.
- If the model deletes a tool result alone, Pi replaces it with `[removed]`.
- An assistant edit keeps the thinking blocks and the tool call blocks.
- Empty text removes the item.
- Invalid JSON, unknown IDs, and added items change nothing.

After each turn, the extension adds a hidden meter message to the session:

```text
[pi] turn 3 | context 23,180 / 1,000,000 tokens | total in 53,725 (cached 21,618) out 1,391 | $0.00 | 0.2 min elapsed | context edits applied to 1 items
```

The meter shows the turn number, the context size, the total tokens of the run, the cost, and the elapsed time. It also reports applied edits and file errors.

The extension adds an `editable-context` system prompt section. This section gives the path of the context file and the path of the session file.

## Limits

- The model cannot add or reorder messages. Pi `context_edit` entries do not support this.
- An edit of an old message invalidates the prompt cache from that message onward.
- Pi threshold compaction stays active. After compaction, the file contains only the messages that Pi keeps.
- If the model removes a user message, two assistant messages can become adjacent. Provider behavior for this case is not tested.
- After `/reload`, the extension rewrites the file without a comparison. Unapplied edits are lost.
- Another extension that also edits context, such as an observational memory extension, can conflict with this extension. Use one context manager in a session.

## Trial launcher

`extensions/pi-freehand-context/pi-freehand` is a launcher script. It starts Pi in a trial mode. The normal `pi` command and its settings do not change.

The launcher runs `pi` with these options:

- `-ne` turns off all configured extensions. The launcher then loads only the extensions in its list with `-e`.
- `-e extensions/pi-freehand-context` always loads this extension.
- `--system-prompt SYSTEM.example.md` replaces Pi's default prompt, tool list, and rules. Pi still adds `AGENTS.md` files, skills, and extension sections.
- `--tools <list>` sets the tools that the model sees. Pi ignores a name that no loaded extension registers.

The launcher passes all other arguments to `pi`. For example, `pi-freehand -c` continues the last session.

Without a configuration file, the launcher loads `builtin:mcp` and `builtin:codemode`, and it gives the model `bash` and `codemode`.

### Configuration

The launcher reads `~/.config/pi-freehand/config.sh` if the file exists. Set `PI_FREEHAND_CONFIG` to use a different file. The file is a bash script that can set three variables:

- `extensions`: a bash array of extension sources. Use a local path, `builtin:<name>`, `npm:<package>`, or `git:<host>/<owner>/<repo>`. The launcher skips a local path that does not exist and shows a warning.
- `tools`: a comma-separated list of tool names.
- `system_prompt`: the path of a system prompt file.

In the file, `$repo_extensions` is the `extensions` folder of this repository. `extensions/pi-freehand-context/config.example.sh` is a full example.

Pi downloads `npm:` and `git:` sources on the first run. It keeps them in `~/.pi/agent/tmp/extensions/` and checks for updates at each start.

### Set up on another machine

1. Install Pi and log in to your model provider. Use the Pi documentation for these steps.
2. Clone this repository.
3. Go to the repository root.
4. Make a link to the launcher in a folder that is on your `PATH`:

   ```bash
   mkdir -p ~/.local/bin
   ln -s "$PWD/extensions/pi-freehand-context/pi-freehand" ~/.local/bin/pi-freehand
   ```

5. Copy the example configuration:

   ```bash
   mkdir -p ~/.config/pi-freehand
   cp extensions/pi-freehand-context/config.example.sh ~/.config/pi-freehand/config.sh
   ```

6. Edit `~/.config/pi-freehand/config.sh`. Add the extension of your model provider if Pi does not include that provider. Remove the extensions that you do not use.
7. Start a trial session:

   ```bash
   pi-freehand
   ```

### Check the trial setup

1. Run a short prompt and keep the session in a temporary folder:

   ```bash
   pi-freehand --session-dir /tmp/pi-freehand-check -p "Reply ok"
   ```

2. Open the new `.jsonl` file in `/tmp/pi-freehand-check`.
3. Find the first `system` message. Its `toolsAdded` list shows the tools that the model saw. Its `sections` object must contain `editable-context`.
4. Find the `custom_message` entry with `customType` `freehand-meter`. It contains the meter line.

To check a context edit, ask the model to read a large file and then remove that output from its context file. The session file then contains a `context_edit` entry.

### Go back to normal Pi

Run `pi`. The launcher does not change Pi settings, so the normal setup starts.

## Install in normal Pi

To use the extension without the launcher, go to this repository root and install the local package:

```bash
pi install "$PWD/extensions/pi-freehand-context"
```

Reload each open Pi session:

```text
/reload
```

Other extensions that change the context can conflict with this extension. See [Limits](#limits).

## Validate

Run the adjacent test with the host `jiti` setup in [Local Pi resources](local-resources.md):

```bash
node "$host/node_modules/jiti/lib/jiti-cli.mjs" extensions/pi-freehand-context/pi-freehand-context.test.ts
```

Run the repository checks:

```bash
git diff --check
pre-commit run --all-files
```
